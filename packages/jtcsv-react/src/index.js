/**
 * jtcsv-react — CJS hand-mirror of src/index.ts.
 *
 * This file is hand-maintained to mirror src/index.ts's public API
 * (post jtcsv-excel-W9 strategy: TS authoritative, JS hand-mirror, .d.ts
 * hand-written).
 */

'use strict';

const React = require('react');
const jsxRuntime = require('react/jsx-runtime');
const jtcsvBrowser = require('jtcsv/browser');
const { inspectCsvStream } = require('jtcsv/import/stream');

const {
  parseCsvFile,
  csvToJson,
  downloadAsCsv,
  ValidationError,
  ParsingError,
  SecurityError,
  FileSystemError,
  LimitError,
  ConfigurationError,
  ERROR_CODES,
} = jtcsvBrowser;

// ---------------------------------------------------------------------------
// useCsvImport
// ---------------------------------------------------------------------------

// Snapshot the latest options and callbacks per inspect, not per render closure.
function useCsvImport(options = {}) {
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const mounted = React.useRef(true);
  const generation = React.useRef(0);
  const active = React.useRef(null);
  const [state, setState] = React.useState({ report: null, progress: null, error: null, status: 'idle' });

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      const previous = active.current;
      active.current = null;
      previous?.detach();
      previous?.controller.abort();
    };
  }, []);

  const cancel = React.useCallback(() => {
    active.current?.cancel();
  }, []);

  const reset = React.useCallback(() => {
    const id = ++generation.current;
    const previous = active.current;
    active.current = null;
    previous?.detach();
    previous?.controller.abort();
    if (mounted.current && generation.current === id) {
      setState({ report: null, progress: null, error: null, status: 'idle' });
    }
  }, []);

  const inspect = React.useCallback(async (source, overrides = {}) => {
    if (!mounted.current) return null;
    // Abort cleanup can synchronously call inspect again; that newer call wins.
    const id = ++generation.current;
    const previous = active.current;
    active.current = null;
    previous?.detach();
    previous?.controller.abort();
    if (!mounted.current || generation.current !== id) return null;
    const controller = new AbortController();
    const operation = { controller, detach: () => {}, cancel: (_reason) => {} };
    const current = () => mounted.current && generation.current === id && active.current === operation;
    const wait = pending => new Promise((resolve, reject) => {
      const { signal } = controller;
      const aborted = () => {
        signal.removeEventListener('abort', aborted);
        reject(signal.reason);
      };
      signal.addEventListener('abort', aborted, { once: true });
      pending.then(value => {
        signal.removeEventListener('abort', aborted);
        resolve(value);
      }, error => {
        signal.removeEventListener('abort', aborted);
        reject(error);
      });
      if (signal.aborted) aborted();
    });
    operation.cancel = (reason) => {
      if (!current()) return;
      generation.current++;
      active.current = null;
      operation.detach();
      setState(previous => ({ ...previous, error: null, status: 'cancelled' }));
      controller.abort(reason);
    };
    active.current = operation;
    setState({ report: null, progress: null, error: null, status: 'inspecting' });

    let onError;
    try {
      // Keep framework callbacks out of the core's strictly validated options.
      const { onComplete, onError: errorCallback, ...base } = optionsRef.current;
      onError = errorCallback;
      const merged = { ...base, ...overrides };
      const { signal, onProgress } = merged;
      if (onProgress !== undefined && typeof onProgress !== 'function') {
        throw new TypeError('onProgress must be a function');
      }
      if (signal !== undefined) {
        if (!signal || typeof signal.aborted !== 'boolean'
          || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function') {
          throw new TypeError('signal must be an AbortSignal');
        }
        const abort = () => operation.cancel(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        operation.detach = () => signal.removeEventListener('abort', abort);
        if (signal.aborted) abort();
      }
      if (!current()) return null;
      const report = await wait(inspectCsvStream(source, {
        ...merged,
        signal: controller.signal,
        onProgress: async progress => {
          if (!current()) return;
          setState(previous => ({ ...previous, progress }));
          if (!current()) return;
          await onProgress?.(progress);
        },
      }));
      if (!current()) return null;
      await wait(Promise.resolve(onComplete?.(report)));
      if (!current()) return null;
      setState(previous => ({ ...previous, report, error: null, status: 'complete' }));
      return report;
    } catch (reason) {
      if (!current()) return null;
      const error = reason instanceof Error ? reason : new Error(String(reason));
      setState(previous => ({ ...previous, report: null, error, status: 'error' }));
      if (!current()) return null;
      try {
        await wait(Promise.resolve(onError?.(error)));
      } catch (callbackError) {
        if (!current()) return null;
        throw callbackError;
      }
      return null;
    } finally {
      operation.detach();
      if (active.current === operation) active.current = null;
    }
  }, []);

  return { ...state, inspect, cancel, reset, isInspecting: state.status === 'inspecting' };
}

// ---------------------------------------------------------------------------
// useCsvUpload
// ---------------------------------------------------------------------------

function useCsvUpload(options) {
  const opts = options || {};
  const parseOptions = opts.parseOptions;
  const onParsed = opts.onParsed;
  const onError = opts.onError;

  const [isParsing, setIsParsing] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const mounted = React.useRef(true);
  const generation = React.useRef(0);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);

  const handleFiles = React.useCallback(
    async function handleFiles(files) {
      if (!files) return [];
      const arr = Array.from(files);
      if (arr.length === 0) return [];
      if (!mounted.current) return [];
      const id = ++generation.current;
      const current = () => mounted.current && generation.current === id;

      setIsParsing(true);
      setError(null);
      try {
        const merged = [];
        for (const f of arr) {
          const rows = await parseCsvFile(f, parseOptions);
          if (Array.isArray(rows)) merged.push.apply(merged, rows);
        }
        if (current() && onParsed) onParsed(merged);
        return merged;
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        if (current()) {
          setError(e);
          if (onError) onError(e);
        }
        return [];
      } finally {
        if (current()) setIsParsing(false);
      }
    },
    [parseOptions, onParsed, onError]
  );

  const onDragOver = React.useCallback(function (e) {
    e.preventDefault();
  }, []);

  const onDragEnter = React.useCallback(function (e) {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const onDragLeave = React.useCallback(function (e) {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const onDrop = React.useCallback(
    function (e) {
      e.preventDefault();
      setIsDragging(false);
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        void handleFiles(files);
      }
    },
    [handleFiles]
  );

  const dropzoneProps = { onDragOver, onDragEnter, onDragLeave, onDrop };
  return { handleFiles, isParsing, error, isDragging, dropzoneProps };
}

// ---------------------------------------------------------------------------
// useCsvParse
// ---------------------------------------------------------------------------

function useCsvParse(text, options) {
  return React.useMemo(
    function () {
      if (text == null) {
        return { data: null, error: null, isParsing: false };
      }
      try {
        const data = csvToJson(text, options);
        return { data, error: null, isParsing: false };
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        return { data: null, error: e, isParsing: false };
      }
    },
    [text, options]
  );
}

// ---------------------------------------------------------------------------
// useCsvDownload
// ---------------------------------------------------------------------------

function useCsvDownload() {
  const downloadCsv = React.useCallback(function (data, filename, options) {
    downloadAsCsv(data, filename || 'data.csv', options || {});
  }, []);
  return { downloadCsv };
}

// ---------------------------------------------------------------------------
// <CsvDropZone />
// ---------------------------------------------------------------------------

const CsvDropZone = React.forwardRef(function CsvDropZone(props, ref) {
  const accept = props.accept != null ? props.accept : '.csv,text/csv';
  const multiple = !!props.multiple;
  const parseOptions = props.parseOptions;
  const onParsed = props.onParsed;
  const onError = props.onError;
  const className = props.className;
  const children = props.children;

  const inputRef = React.useRef(null);
  const upload = useCsvUpload({ parseOptions, onParsed, onError });
  const { handleFiles, isParsing, isDragging, dropzoneProps } = upload;

  const onInputChange = React.useCallback(
    function (e) {
      const files = e.target.files;
      if (files && files.length) void handleFiles(files);
    },
    [handleFiles]
  );

  const onClick = React.useCallback(function () {
    if (inputRef.current) inputRef.current.click();
  }, []);

  const onKeyDown = React.useCallback(function (event) {
    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onClick();
    }
  }, [onClick]);

  const baseClass = ['jtcsv-react-dropzone'];
  if (isDragging) baseClass.push('is-dragging');
  if (isParsing) baseClass.push('is-parsing');
  if (className) baseClass.push(className);

  const inputEl = jsxRuntime.jsx('input', {
    ref: inputRef,
    type: 'file',
    accept,
    multiple,
    onChange: onInputChange,
    style: { display: 'none' },
    'data-testid': 'jtcsv-react-file-input',
  });

  const labelEl =
    children != null
      ? children
      : jsxRuntime.jsx(
          'span',
          { className: 'jtcsv-react-dropzone-label' },
          isDragging ? 'Release to upload' : isParsing ? 'Parsing…' : 'Drop CSV here'
        );

  return jsxRuntime.jsxs(
    'div',
    Object.assign(
      {
        ref,
        role: 'button',
        tabIndex: 0,
        onClick,
        onKeyDown,
        className: baseClass.join(' '),
      },
      dropzoneProps,
      { children: [inputEl, labelEl] }
    )
  );
});

module.exports = {
  useCsvImport,
  useCsvUpload,
  useCsvParse,
  useCsvDownload,
  CsvDropZone,
  ValidationError,
  ParsingError,
  SecurityError,
  FileSystemError,
  LimitError,
  ConfigurationError,
  ERROR_CODES,
};
