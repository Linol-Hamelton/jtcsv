/**
 * jtcsv-vue — Vue 3 plugin, composables, and v-csv-upload directive
 * for the jtcsv CSV/JSON toolkit. CommonJS hand-mirror of index.ts.
 *
 * Imports from `jtcsv/browser` so File / Blob / FileReader APIs work in
 * the browser at runtime.
 */

'use strict';

Object.defineProperty(exports, '__esModule', { value: true });

const vue = require('vue');
const jtcsvBrowser = require('jtcsv/browser');
const { inspectCsvStream } = require('jtcsv/import/stream');

const {
  csvToJson,
  jsonToCsv,
  csvToJsonAsync,
  jsonToCsvAsync,
  parseCsvFile,
  downloadAsCsv,
  ValidationError,
  ParsingError,
  SecurityError,
  FileSystemError,
  LimitError,
  ConfigurationError,
  ERROR_CODES,
} = jtcsvBrowser;

const jtcsvKey = Symbol.for('jtcsv');

function buildInstance(opts) {
  const { async = true } = opts || {};
  const instance = {
    csvToJson: (csv, o) => csvToJson(csv, o),
    jsonToCsv: (data, o) => jsonToCsv(data, o),
  };
  if (async) {
    instance.csvToJsonAsync = (csv, o) => csvToJsonAsync(csv, o);
    instance.jsonToCsvAsync = (data, o) => jsonToCsvAsync(data, o);
  }
  return instance;
}

const csvUploadDirective = {
  mounted(el, binding) {
    const state = { binding: binding.value, generation: 0, disposed: false };
    const handler = async (event) => {
      const target = event.target;
      const file = target && target.files && target.files[0];
      if (!file) return;
      const generation = ++state.generation;
      const { onLoad, onError, options } = state.binding || {};
      try {
        const data = await parseCsvFile(file, options || {});
        if (!state.disposed && generation === state.generation && onLoad) onLoad(data, file);
      } catch (err) {
        if (!state.disposed && generation === state.generation && onError) onError(err, file);
      }
    };
    el.__jtcsvCsvUploadState = state;
    el.__jtcsvCsvUploadHandler = handler;
    el.addEventListener('change', handler);
  },
  updated(el, binding) {
    const state = el.__jtcsvCsvUploadState;
    if (state) {
      state.binding = binding.value;
      state.generation++;
    }
  },
  unmounted(el) {
    const state = el.__jtcsvCsvUploadState;
    if (state) state.disposed = true;
    delete el.__jtcsvCsvUploadState;
    const handler = el.__jtcsvCsvUploadHandler;
    if (handler) {
      el.removeEventListener('change', handler);
      delete el.__jtcsvCsvUploadHandler;
    }
  },
};

function createJtcsvPlugin(options) {
  const opts = options || {};
  const propertyName = opts.propertyName || '$jtcsv';
  const provideComposable = opts.provideComposable !== false;
  const instance = buildInstance(opts);
  return {
    install(app) {
      app.provide(jtcsvKey, instance);
      if (provideComposable) {
        app.provide('jtcsv', instance);
      }
      app.config.globalProperties[propertyName] = instance;
      app.directive('csv-upload', csvUploadDirective);
    },
  };
}

function useJtcsv() {
  const instance = vue.inject(jtcsvKey, undefined) || vue.inject('jtcsv');
  if (!instance) {
    throw new Error(
      'jtcsv-vue: plugin not installed. Call app.use(createJtcsvPlugin()) in your Vue app entry point.'
    );
  }
  return instance;
}

function useJtcsvAsync() {
  const jtcsv = useJtcsv();
  const csvToJsonImpl =
    jtcsv.csvToJsonAsync || ((csv, o) => Promise.resolve(jtcsv.csvToJson(csv, o)));
  const jsonToCsvImpl =
    jtcsv.jsonToCsvAsync || ((data, o) => Promise.resolve(jtcsv.jsonToCsv(data, o)));
  return {
    csvToJson: csvToJsonImpl,
    jsonToCsv: jsonToCsvImpl,
    csvToJsonAsync: csvToJsonImpl,
    jsonToCsvAsync: jsonToCsvImpl,
  };
}

function useCsvUpload(opts) {
  const o = opts || {};
  const parseOptions = o.parseOptions;
  const onParsed = o.onParsed;
  const onError = o.onError;
  const isParsing = vue.ref(false);
  const error = vue.ref(null);
  const isDragging = vue.ref(false);
  let generation = 0;
  let disposed = false;
  if (vue.getCurrentScope()) vue.onScopeDispose(() => { disposed = true; generation++; });

  const handleFiles = async (files) => {
    const fileList = files ? Array.from(files) : [];
    const file = fileList[0];
    if (!file || disposed) return null;
    const operation = ++generation;
    isParsing.value = true;
    error.value = null;
    try {
      const data = await parseCsvFile(file, parseOptions || {});
      if (disposed || operation !== generation) return null;
      if (onParsed) onParsed(data, file);
      return data;
    } catch (err) {
      if (disposed || operation !== generation) return null;
      error.value = err;
      if (onError) onError(err, file);
      return null;
    } finally {
      if (!disposed && operation === generation) isParsing.value = false;
    }
  };

  const onDragOver = (event) => {
    event.preventDefault();
    if (!disposed) isDragging.value = true;
  };
  const onDragLeave = (_event) => {
    if (!disposed) isDragging.value = false;
  };
  const onDrop = async (event) => {
    event.preventDefault();
    if (!disposed) isDragging.value = false;
    const files = event.dataTransfer ? event.dataTransfer.files : null;
    return handleFiles(files);
  };

  return { isParsing, error, isDragging, handleFiles, onDragOver, onDragLeave, onDrop };
}

function normalizeError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

function useCsvImport(options = {}) {
  const report = vue.shallowRef(null);
  const progress = vue.shallowRef(null);
  const error = vue.shallowRef(null);
  const status = vue.ref('idle');
  let disposed = false;
  let generation = 0;
  let active = null;

  const cancel = () => {
    const operation = active;
    if (!operation) {
      return;
    }
    active = null;
    operation.detach();
    status.value = 'cancelled';
    operation.controller.abort();
  };
  const reset = () => {
    if (disposed) {
      return;
    }
    const requested = ++generation;
    cancel();
    const current = () => !disposed && generation === requested;
    if (!current()) {
      return;
    }
    report.value = null;
    if (!current()) {
      return;
    }
    progress.value = null;
    if (!current()) {
      return;
    }
    error.value = null;
    if (!current()) {
      return;
    }
    status.value = 'idle';
  };
  if (vue.getCurrentScope()) {
    vue.onScopeDispose(() => {
      disposed = true;
      cancel();
    });
  }

  const inspect = async (source, overrides = {}) => {
    if (disposed) {
      return null;
    }
    const requested = ++generation;
    cancel();
    if (disposed || generation !== requested) {
      return null;
    }
    const operation = { controller: new AbortController(), detach: () => {} };
    active = operation;
    const current = () => !disposed && active === operation && !operation.controller.signal.aborted;
    // Interrupt even a pending user callback, while still observing its rejection.
    const wait = (pending) => new Promise((resolve, reject) => {
      const signal = operation.controller.signal;
      const aborted = () => {
        signal.removeEventListener('abort', aborted);
        reject(signal.reason);
      };
      signal.addEventListener('abort', aborted, { once: true });
      pending.then(value => {
        signal.removeEventListener('abort', aborted);
        resolve(value);
      }, failure => {
        signal.removeEventListener('abort', aborted);
        reject(failure);
      });
      if (signal.aborted) {
        aborted();
      }
    });
    let onError;
    try {
      // Each write can synchronously reset, dispose, or start a newer inspection.
      report.value = null;
      if (!current()) {
        return null;
      }
      progress.value = null;
      if (!current()) {
        return null;
      }
      error.value = null;
      if (!current()) {
        return null;
      }
      status.value = 'inspecting';
      if (!current()) {
        return null;
      }
      const { onComplete, onError: errorCallback, onProgress, signal, ...streamOptions } = { ...options, ...overrides };
      onError = errorCallback;
      if (onProgress !== undefined && typeof onProgress !== 'function') {
        throw new TypeError('onProgress must be a function');
      }
      if (signal !== undefined) {
        if (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function') {
          throw new TypeError('signal must be an AbortSignal');
        }
        const aborted = () => {
          if (active === operation) {
            cancel();
          }
        };
        operation.detach = () => signal.removeEventListener('abort', aborted);
        signal.addEventListener('abort', aborted, { once: true });
        if (signal.aborted) {
          aborted();
        }
      }
      if (!current()) {
        return null;
      }
      const result = await wait(inspectCsvStream(source, {
        ...streamOptions,
        signal: operation.controller.signal,
        onProgress: async event => {
          if (!current()) {
            return;
          }
          progress.value = event;
          if (current()) {
            await onProgress?.(event);
          }
        }
      }));
      if (!current()) {
        return null;
      }
      await wait(Promise.resolve().then(() => {
        if (current()) {
          return onComplete?.(result);
        }
      }));
      if (!current()) {
        return null;
      }
      report.value = result;
      if (!current()) {
        return null;
      }
      status.value = 'complete';
      return current() ? result : null;
    } catch (failure) {
      if (!current()) {
        return null;
      }
      const normalized = normalizeError(failure);
      error.value = normalized;
      if (!current()) {
        return null;
      }
      status.value = 'error';
      try {
        await wait(Promise.resolve().then(() => {
          if (current()) {
            return onError?.(normalized);
          }
        }));
      } catch (callbackError) {
        if (!current()) {
          return null;
        }
        throw callbackError;
      }
      return null;
    } finally {
      operation.detach();
      if (active === operation) {
        active = null;
      }
    }
  };
  return { inspect, cancel, reset, report, progress, error, status, isInspecting: vue.computed(() => status.value === 'inspecting') };
}

function useCsvDownload() {
  return {
    downloadCsv: (data, filename, options) => {
      downloadAsCsv(data, filename || 'export.csv', options || {});
    },
  };
}

exports.createJtcsvPlugin = createJtcsvPlugin;
exports.jtcsvKey = jtcsvKey;
exports.csvUploadDirective = csvUploadDirective;
exports.useJtcsv = useJtcsv;
exports.useJtcsvAsync = useJtcsvAsync;
exports.useCsvUpload = useCsvUpload;
exports.useCsvImport = useCsvImport;
exports.useCsvDownload = useCsvDownload;
exports.ValidationError = ValidationError;
exports.ParsingError = ParsingError;
exports.SecurityError = SecurityError;
exports.FileSystemError = FileSystemError;
exports.LimitError = LimitError;
exports.ConfigurationError = ConfigurationError;
exports.ERROR_CODES = ERROR_CODES;
exports.default = createJtcsvPlugin();
