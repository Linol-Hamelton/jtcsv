/**
 * jtcsv-react — React hooks and components for jtcsv.
 *
 * Public API:
 *   - useCsvImport(options?)
 *   - useCsvUpload({ parseOptions?, onParsed?, onError? })
 *   - useCsvParse(text, options?)
 *   - useCsvDownload()
 *   - <CsvDropZone />
 *
 * @version 0.1.0
 * @date 2026-06-15
 */

import * as React from 'react';
import {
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
} from 'jtcsv/browser';
import { inspectCsvStream } from 'jtcsv/import/stream';
import type {
  CsvImportSource,
  CsvImportStreamOptions,
  CsvImportReport,
  CsvImportProgress,
} from 'jtcsv/import/stream';

export type {
  CsvImportSource,
  CsvImportStreamOptions,
  CsvImportReport,
  CsvImportProgress,
} from 'jtcsv/import/stream';

// ---------------------------------------------------------------------------
// Re-exports
// ---------------------------------------------------------------------------

export {
  ValidationError,
  ParsingError,
  SecurityError,
  FileSystemError,
  LimitError,
  ConfigurationError,
  ERROR_CODES,
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UseCsvImportOptions extends CsvImportStreamOptions {
  onComplete?: (report: CsvImportReport) => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}

export type CsvImportStatus = 'idle' | 'inspecting' | 'complete' | 'cancelled' | 'error';

export interface UseCsvImportReturn {
  inspect: (source: CsvImportSource, overrides?: CsvImportStreamOptions) => Promise<CsvImportReport | null>;
  cancel: () => void;
  reset: () => void;
  report: CsvImportReport | null;
  progress: CsvImportProgress | null;
  error: Error | null;
  status: CsvImportStatus;
  isInspecting: boolean;
}

export interface UseCsvUploadOptions {
  parseOptions?: any;
  onParsed?: (rows: any[]) => void;
  onError?: (err: Error) => void;
}

export interface DropzoneProps {
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnter: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
}

export interface UseCsvUploadReturn {
  handleFiles: (files: FileList | File[] | null | undefined) => Promise<any[]>;
  isParsing: boolean;
  error: Error | null;
  isDragging: boolean;
  dropzoneProps: DropzoneProps;
}

export interface UseCsvParseReturn {
  data: any[] | null;
  error: Error | null;
  isParsing: boolean;
}

export interface CsvDropZoneProps {
  accept?: string;
  multiple?: boolean;
  parseOptions?: any;
  onParsed?: (rows: any[]) => void;
  onError?: (err: Error) => void;
  className?: string;
  children?: React.ReactNode;
}

// ---------------------------------------------------------------------------
// useCsvImport
// ---------------------------------------------------------------------------

/**
 * Options and callbacks are snapshotted from the latest render on each inspect.
 * Cancellation returns null; onError rejections propagate while still current.
 */
export function useCsvImport(options: UseCsvImportOptions = {}): UseCsvImportReturn {
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const mounted = React.useRef(true);
  const generation = React.useRef(0);
  const active = React.useRef<{
    controller: AbortController;
    detach: () => void;
    cancel: (reason?: unknown) => void;
  } | null>(null);
  const [state, setState] = React.useState<{
    report: CsvImportReport | null;
    progress: CsvImportProgress | null;
    error: Error | null;
    status: CsvImportStatus;
  }>({ report: null, progress: null, error: null, status: 'idle' });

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

  const inspect = React.useCallback(async (
    source: CsvImportSource,
    overrides: CsvImportStreamOptions = {}
  ): Promise<CsvImportReport | null> => {
    if (!mounted.current) return null;
    // Abort cleanup can synchronously call inspect again; that newer call wins.
    const id = ++generation.current;
    const previous = active.current;
    active.current = null;
    previous?.detach();
    previous?.controller.abort();
    if (!mounted.current || generation.current !== id) return null;
    const controller = new AbortController();
    const operation = { controller, detach: () => {}, cancel: (_reason?: unknown) => {} };
    const current = () => mounted.current && generation.current === id && active.current === operation;
    const wait = <T,>(pending: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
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
    operation.cancel = (reason?: unknown) => {
      if (!current()) return;
      generation.current++;
      active.current = null;
      operation.detach();
      setState(previous => ({ ...previous, error: null, status: 'cancelled' }));
      controller.abort(reason);
    };
    active.current = operation;
    setState({ report: null, progress: null, error: null, status: 'inspecting' });

    let onError: UseCsvImportOptions['onError'];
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

export function useCsvUpload(options: UseCsvUploadOptions = {}): UseCsvUploadReturn {
  const { parseOptions, onParsed, onError } = options;
  const [isParsing, setIsParsing] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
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
    async (files: FileList | File[] | null | undefined): Promise<any[]> => {
      if (!files) return [];
      const arr: File[] = Array.from(files as any) as File[];
      if (arr.length === 0) return [];
      if (!mounted.current) return [];
      const id = ++generation.current;
      const current = () => mounted.current && generation.current === id;

      setIsParsing(true);
      setError(null);
      try {
        const merged: any[] = [];
        for (const f of arr) {
          const rows = await parseCsvFile(f, parseOptions);
          if (Array.isArray(rows)) merged.push(...rows);
        }
        if (current() && onParsed) onParsed(merged);
        return merged;
      } catch (err: any) {
        const e: Error = err instanceof Error ? err : new Error(String(err));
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

  const onDragOver = React.useCallback((e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
  }, []);

  const onDragEnter = React.useCallback((e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const onDragLeave = React.useCallback((e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const onDrop = React.useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        // Fire-and-forget; consumers can also await handleFiles directly.
        void handleFiles(files);
      }
    },
    [handleFiles]
  );

  const dropzoneProps: DropzoneProps = { onDragOver, onDragEnter, onDragLeave, onDrop };

  return { handleFiles, isParsing, error, isDragging, dropzoneProps };
}

// ---------------------------------------------------------------------------
// useCsvParse
// ---------------------------------------------------------------------------

export function useCsvParse(
  text: string | null | undefined,
  options?: any
): UseCsvParseReturn {
  return React.useMemo<UseCsvParseReturn>(() => {
    if (text == null) {
      return { data: null, error: null, isParsing: false };
    }
    try {
      const data = csvToJson(text, options);
      return { data, error: null, isParsing: false };
    } catch (err: any) {
      const e: Error = err instanceof Error ? err : new Error(String(err));
      return { data: null, error: e, isParsing: false };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, options]);
}

// ---------------------------------------------------------------------------
// useCsvDownload
// ---------------------------------------------------------------------------

export interface UseCsvDownloadReturn {
  downloadCsv: (data: any[], filename?: string, options?: any) => void;
}

export function useCsvDownload(): UseCsvDownloadReturn {
  const downloadCsv = React.useCallback(
    (data: any[], filename: string = 'data.csv', options: any = {}) => {
      downloadAsCsv(data, filename, options);
    },
    []
  );
  return { downloadCsv };
}

// ---------------------------------------------------------------------------
// <CsvDropZone />
// ---------------------------------------------------------------------------

export const CsvDropZone = React.forwardRef<HTMLDivElement, CsvDropZoneProps>(
  function CsvDropZone(
    {
      accept = '.csv,text/csv',
      multiple = false,
      parseOptions,
      onParsed,
      onError,
      className,
      children,
    },
    ref
  ) {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const { handleFiles, isParsing, isDragging, dropzoneProps } = useCsvUpload({
      parseOptions,
      onParsed,
      onError,
    });

    const onInputChange = React.useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (files && files.length) {
          void handleFiles(files);
        }
      },
      [handleFiles]
    );

    const onClick = React.useCallback(() => {
      inputRef.current && inputRef.current.click();
    }, []);

    const onKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        onClick();
      }
    }, [onClick]);

    const baseClass = ['jtcsv-react-dropzone'];
    if (isDragging) baseClass.push('is-dragging');
    if (isParsing) baseClass.push('is-parsing');
    if (className) baseClass.push(className);

    return (
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={onKeyDown}
        className={baseClass.join(' ')}
        {...dropzoneProps}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={onInputChange}
          style={{ display: 'none' }}
          data-testid="jtcsv-react-file-input"
        />
        {children != null ? (
          children
        ) : (
          <span className="jtcsv-react-dropzone-label">
            {isDragging ? 'Release to upload' : isParsing ? 'Parsing…' : 'Drop CSV here'}
          </span>
        )}
      </div>
    );
  }
);
