/** @jest-environment node */

const mockInspectCsvStream = jest.fn();
const mockParseCsvFile = jest.fn();

jest.mock('jtcsv/import/stream', () => ({
  inspectCsvStream: (...args: any[]) => mockInspectCsvStream(...args),
}));
jest.mock('jtcsv/browser', () => ({ parseCsvFile: (...args: any[]) => mockParseCsvFile(...args) }));

import { createRenderer, createSSRApp, defineComponent, effectScope, h, isRef, reactive, watch } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { UseCsvImportReturn } from '../src/index';

const actualInspectCsvStream = jest.requireActual('../../../src/entry-import-stream').inspectCsvStream;
const inspectCsv = jest.requireActual('../../../src/entry-import').inspectCsv;
const variants = [
  ['TypeScript source', require('../src/index.ts')],
  ['CommonJS entry', require('../src/index.js')],
] as const;

function deferred<T = any>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function* source(text = 'id,name\n1,A\n') {
  yield text.slice(0, 5);
  yield text.slice(5);
}

async function flush() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

// A real Vue component lifecycle without DOM/File globals or a test-utils dependency.
function mount<T>(setup: () => T) {
  const renderer = createRenderer<any, any>({
    createElement: tag => ({ tag, children: [] }),
    createText: text => ({ text }),
    createComment: text => ({ text }),
    insert: (node, parent) => { node.parent = parent; parent.children.push(node); },
    remove: node => { node.parent.children = node.parent.children.filter((child: any) => child !== node); },
    setText: (node, text) => { node.text = text; },
    setElementText: (node, text) => { node.text = text; },
    parentNode: node => node.parent,
    nextSibling: () => null,
    patchProp: () => {},
  });
  let api!: T;
  const app = renderer.createApp(defineComponent({ setup() { api = setup(); return () => h('div'); } }));
  app.mount({ children: [] });
  return { api, unmount: () => app.unmount() };
}

describe.each(variants)('%s useCsvImport', (_name, adapter) => {
  const cleanups: (() => void)[] = [];
  const useImport = (options?: any): UseCsvImportReturn => {
    const scope = effectScope();
    cleanups.push(() => scope.stop());
    return scope.run(() => adapter.useCsvImport(options))!;
  };

  beforeEach(() => {
    mockInspectCsvStream.mockReset().mockImplementation(actualInspectCsvStream);
    mockParseCsvFile.mockReset();
  });
  afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); });

  test('SSR/unscoped initialization never reads File or Blob and emits no lifecycle warning', async () => {
    const descriptors = ['File', 'Blob'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [key] of descriptors) Object.defineProperty(globalThis, key, { configurable: true, get() { throw new Error(`${key} accessed`); } });
      const api = adapter.useCsvImport();
      expect(api.status.value).toBe('idle');
      expect(api.report.value).toBeNull();
      expect(api.progress.value).toBeNull();
      expect(api.error.value).toBeNull();
      expect(api.isInspecting.value).toBe(false);
      expect(isRef(api.isInspecting)).toBe(true);
      const app = createSSRApp({ setup() { const state = adapter.useCsvImport(); return () => h('div', state.status.value); } });
      expect(await renderToString(app)).toBe('<div>idle</div>');
      expect(warn).not.toHaveBeenCalled();
    } finally {
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      warn.mockRestore();
    }
  });

  test('real asynchronous source produces bounded report and terminal progress', async () => {
    const onComplete = jest.fn();
    const onProgress = jest.fn();
    const api = useImport({ previewRows: 1, parseNumbers: true, onComplete, onProgress });
    const pending = api.inspect(source('id,name\n1,A\n2,B\n'));
    expect(api.isInspecting.value).toBe(true);
    const result = await pending;
    expect(result!.valid).toBe(true);
    expect(result!.data).toEqual([{ id: 1, name: 'A' }]);
    expect(result!.meta.recordsRead).toBe(2);
    expect(result!.meta.previewTruncated).toBe(true);
    expect(api.report.value).toBe(result);
    expect(api.status.value).toBe('complete');
    expect(api.isInspecting.value).toBe(false);
    expect(api.progress.value).toMatchObject({ done: true, recordsRead: 2 });
    expect(onComplete).toHaveBeenCalledWith(result);
    expect(onProgress).toHaveBeenLastCalledWith(api.progress.value);
  });

  test('invalid CSV is a completed diagnostic report, not an exception', async () => {
    const onError = jest.fn();
    const onComplete = jest.fn();
    const api = useImport({ onError, onComplete });
    const result = await api.inspect(source('id,id\n1,2\n'));
    expect(result!.valid).toBe(false);
    expect(result!.errors[0].code).toBe('DUPLICATE_HEADER');
    expect(api.status.value).toBe('complete');
    expect(api.error.value).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledWith(result);
  });

  test('snapshots current reactive option keys and callbacks per operation with call overrides', async () => {
    const first = deferred();
    mockInspectCsvStream.mockReturnValueOnce(first.promise).mockResolvedValueOnce(inspectCsv('id\n2'));
    const original = jest.fn();
    const replacement = jest.fn();
    const options = reactive({ delimiter: ';', previewRows: 4, onComplete: original });
    const api = useImport(options);
    const pending = api.inspect(source(), { delimiter: ',', previewRows: 1 });
    options.delimiter = '|';
    options.previewRows = 2;
    options.onComplete = replacement;
    expect(mockInspectCsvStream.mock.calls[0][1]).toMatchObject({ delimiter: ',', previewRows: 1 });
    expect(mockInspectCsvStream.mock.calls[0][1]).not.toHaveProperty('onComplete');
    first.resolve(inspectCsv('id\n1'));
    await pending;
    expect(original).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();
    await api.inspect(source());
    expect(mockInspectCsvStream.mock.calls[1][1]).toMatchObject({ delimiter: '|', previewRows: 2 });
    expect(replacement).toHaveBeenCalledTimes(1);
  });

  test('awaits progress observers before pulling the next source chunk', async () => {
    const gate = deferred<void>();
    const entered = deferred<void>();
    const next = jest.fn().mockResolvedValueOnce({ done: false, value: 'id\n1\n' }).mockResolvedValue({ done: true });
    const input = { [Symbol.asyncIterator]: () => ({ next }) };
    const api = useImport({ onProgress: async (event: any) => { if (!event.done) { entered.resolve(); await gate.promise; } } });
    const pending = api.inspect(input);
    await entered.promise;
    expect(next).toHaveBeenCalledTimes(1);
    expect(api.progress.value!.done).toBe(false);
    gate.resolve();
    await pending;
    expect(next).toHaveBeenCalledTimes(2);
  });

  test('awaits completion observers before publishing success', async () => {
    const gate = deferred<void>();
    const entered = deferred<void>();
    const api = useImport({ onComplete: async () => { entered.resolve(); await gate.promise; } });
    const pending = api.inspect(source());
    await entered.promise;
    expect(api.status.value).toBe('inspecting');
    expect(api.report.value).toBeNull();
    gate.resolve();
    expect(await pending).not.toBeNull();
    expect(api.status.value).toBe('complete');
  });

  test('cancels a pending source promptly and requests source cleanup', async () => {
    const entered = deferred<void>();
    const closed = jest.fn().mockResolvedValue({ done: true });
    const input = { [Symbol.asyncIterator]: () => ({ next: () => { entered.resolve(); return new Promise<any>(() => {}); }, return: closed }) };
    const onError = jest.fn();
    const onComplete = jest.fn();
    const api = useImport({ onError, onComplete });
    const pending = api.inspect(input);
    await entered.promise;
    api.cancel();
    expect(await pending).toBeNull();
    expect(api.status.value).toBe('cancelled');
    expect(api.error.value).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  test('chains external abort and immediately removes its listener', async () => {
    mockInspectCsvStream.mockReturnValue(new Promise(() => {}));
    const external = new AbortController();
    const add = jest.spyOn(external.signal, 'addEventListener');
    const remove = jest.spyOn(external.signal, 'removeEventListener');
    const api = useImport({ signal: external.signal });
    const pending = api.inspect(source());
    const internal = mockInspectCsvStream.mock.calls[0][1].signal;
    expect(internal).not.toBe(external.signal);
    external.abort('user cancelled');
    expect(internal.aborted).toBe(true);
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
    expect(await pending).toBeNull();
    expect(api.status.value).toBe('cancelled');
  });

  test('pre-aborted external signal never starts the inspector or invokes observers', async () => {
    const controller = new AbortController();
    controller.abort();
    const onComplete = jest.fn();
    const onError = jest.fn();
    const api = useImport({ signal: controller.signal, onComplete, onError });
    expect(await api.inspect(source())).toBeNull();
    expect(api.status.value).toBe('cancelled');
    expect(mockInspectCsvStream).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  test('external signal overrides replace defaults and detach after successful completion', async () => {
    const base = new AbortController();
    const override = new AbortController();
    const addBase = jest.spyOn(base.signal, 'addEventListener');
    const remove = jest.spyOn(override.signal, 'removeEventListener');
    const api = useImport({ signal: base.signal });
    await api.inspect(source(), { signal: override.signal });
    expect(addBase).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    override.abort();
    expect(api.status.value).toBe('complete');
  });

  test('latest inspection wins even when an obsolete inspector ignores abort', async () => {
    const old = deferred();
    const latest = deferred();
    mockInspectCsvStream.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const onComplete = jest.fn();
    const onProgress = jest.fn();
    const api = useImport({ onComplete, onProgress });
    const first = api.inspect(source());
    const oldOptions = mockInspectCsvStream.mock.calls[0][1];
    const second = api.inspect(source());
    expect(oldOptions.signal.aborted).toBe(true);
    await oldOptions.onProgress({ done: true, recordsRead: 999 });
    old.resolve(inspectCsv('id\nold'));
    expect(await first).toBeNull();
    expect(api.progress.value).toBeNull();
    expect(api.status.value).toBe('inspecting');
    expect(onProgress).not.toHaveBeenCalled();
    const result = inspectCsv('id\nlatest');
    latest.resolve(result);
    expect(await second).toBe(result);
    expect(api.report.value).toBe(result);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  test('obsolete rejections cannot overwrite a newer successful inspection', async () => {
    const old = deferred();
    mockInspectCsvStream.mockReturnValueOnce(old.promise).mockResolvedValueOnce(inspectCsv('id\nnew'));
    const onError = jest.fn();
    const api = useImport({ onError });
    const first = api.inspect(source());
    const latest = await api.inspect(source());
    old.reject(new Error('late failure'));
    expect(await first).toBeNull();
    expect(api.report.value).toBe(latest);
    expect(api.error.value).toBeNull();
    expect(api.status.value).toBe('complete');
    expect(onError).not.toHaveBeenCalled();
  });

  test('reset cancels active work and clears all prior state without late updates', async () => {
    const stalled = deferred();
    mockInspectCsvStream.mockResolvedValueOnce(inspectCsv('id\n1')).mockReturnValueOnce(stalled.promise);
    const api = useImport();
    await api.inspect(source());
    const pending = api.inspect(source());
    const options = mockInspectCsvStream.mock.calls[1][1];
    await options.onProgress({ done: false, recordsRead: 1 });
    api.reset();
    expect(options.signal.aborted).toBe(true);
    expect(await pending).toBeNull();
    expect([api.report.value, api.progress.value, api.error.value]).toEqual([null, null, null]);
    expect(api.status.value).toBe('idle');
    stalled.resolve(inspectCsv('id\nlate'));
    await flush();
    expect(api.status.value).toBe('idle');
  });

  test('scope disposal aborts, detaches external listeners, and prevents reuse', async () => {
    const scope = effectScope();
    const external = new AbortController();
    const remove = jest.spyOn(external.signal, 'removeEventListener');
    mockInspectCsvStream.mockReturnValue(new Promise(() => {}));
    const onComplete = jest.fn();
    const api = scope.run(() => adapter.useCsvImport({ signal: external.signal, onComplete }))!;
    const pending = api.inspect(source());
    const options = mockInspectCsvStream.mock.calls[0][1];
    scope.stop();
    expect(options.signal.aborted).toBe(true);
    expect(remove).toHaveBeenCalled();
    expect(await pending).toBeNull();
    expect(await api.inspect(source())).toBeNull();
    await options.onProgress({ done: true });
    expect(api.progress.value).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(1);
  });

  test('component unmount cancels work and suppresses late callbacks', async () => {
    const stalled = deferred();
    mockInspectCsvStream.mockReturnValue(stalled.promise);
    const onComplete = jest.fn();
    const mounted = mount(() => adapter.useCsvImport({ onComplete }));
    const pending = mounted.api.inspect(source());
    const signal = mockInspectCsvStream.mock.calls[0][1].signal;
    mounted.unmount();
    expect(signal.aborted).toBe(true);
    expect(await pending).toBeNull();
    stalled.resolve(inspectCsv('id\nlate'));
    await flush();
    expect(onComplete).not.toHaveBeenCalled();
    expect(mounted.api.report.value).toBeNull();
  });

  test('normalizes source failures and awaits onError', async () => {
    mockInspectCsvStream.mockRejectedValue('source failed');
    const entered = deferred<void>();
    const gate = deferred<void>();
    const onError = jest.fn(async () => { entered.resolve(); await gate.promise; });
    const api = useImport({ onError });
    const pending = api.inspect(source());
    await entered.promise;
    expect(api.status.value).toBe('error');
    expect(api.error.value).toBeInstanceOf(Error);
    expect(api.error.value!.message).toBe('source failed');
    expect(onError).toHaveBeenCalledWith(api.error.value);
    gate.resolve();
    expect(await pending).toBeNull();
  });

  test.each(['onProgress', 'onComplete'])('%s rejection becomes error state and invokes onError', async callback => {
    const failure = new Error(`${callback} failed`);
    const onError = jest.fn();
    const api = useImport({ [callback]: async () => { throw failure; }, onError });
    expect(await api.inspect(source())).toBeNull();
    expect(api.error.value).toBe(failure);
    expect(api.status.value).toBe('error');
    expect(api.report.value).toBeNull();
    expect(onError).toHaveBeenCalledWith(failure);
  });

  test.each(['onProgress', 'onComplete'])('%s AbortError is still a callback failure when no cancellation occurred', async callback => {
    const failure = new Error('observer failed');
    failure.name = 'AbortError';
    const external = new AbortController();
    const onError = jest.fn();
    const api = useImport({ signal: external.signal, [callback]: async () => { throw failure; }, onError });
    expect(await api.inspect(source())).toBeNull();
    expect(api.error.value).toBe(failure);
    expect(api.status.value).toBe('error');
    expect(api.report.value).toBeNull();
    expect(api.isInspecting.value).toBe(false);
    expect(external.signal.aborted).toBe(false);
    expect(mockInspectCsvStream.mock.calls[0][1].signal.aborted).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  test('onError rejection escapes inspect instead of being swallowed', async () => {
    const sourceFailure = new Error('source');
    const callbackFailure = new Error('observer');
    mockInspectCsvStream.mockRejectedValue(sourceFailure);
    const api = useImport({ onError: async () => { throw callbackFailure; } });
    await expect(api.inspect(source())).rejects.toBe(callbackFailure);
    expect(api.error.value).toBe(sourceFailure);
    expect(api.status.value).toBe('error');
  });

  test('cancellation interrupts a pending completion callback without onError', async () => {
    const entered = deferred<void>();
    const gate = deferred<void>();
    const onError = jest.fn();
    const api = useImport({ onComplete: () => { entered.resolve(); return gate.promise; }, onError });
    const pending = api.inspect(source());
    await entered.promise;
    api.cancel();
    expect(await pending).toBeNull();
    gate.reject(new Error('obsolete callback failure'));
    await flush();
    expect(api.status.value).toBe('cancelled');
    expect(api.error.value).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  test('starting a new operation clears an earlier error and progress', async () => {
    mockInspectCsvStream.mockRejectedValueOnce(new Error('first'));
    const api = useImport();
    await api.inspect(source());
    expect(api.error.value).not.toBeNull();
    const stalled = deferred();
    mockInspectCsvStream.mockReturnValueOnce(stalled.promise);
    const pending = api.inspect(source());
    expect(api.error.value).toBeNull();
    expect(api.progress.value).toBeNull();
    expect(api.report.value).toBeNull();
    api.cancel();
    await pending;
  });

  test('invalid stream options are errors rather than ignored by the callback wrapper', async () => {
    const onError = jest.fn();
    const api = useImport({ onError });
    expect(await api.inspect(source(), { onProgress: 1 } as any)).toBeNull();
    expect(api.error.value).toBeInstanceOf(TypeError);
    expect(api.status.value).toBe('error');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(await api.inspect(source(), { signal: {} } as any)).toBeNull();
    expect(api.error.value!.message).toMatch(/AbortSignal/);
  });

  test('a producer AbortError without an actual abort is reported as an error', async () => {
    const failure = new Error('aborted');
    failure.name = 'AbortError';
    const external = new AbortController();
    const input = { [Symbol.asyncIterator]: () => ({ next: async () => { throw failure; } }) };
    const onError = jest.fn();
    const onComplete = jest.fn();
    const api = useImport({ signal: external.signal, onError, onComplete });
    expect(await api.inspect(input)).toBeNull();
    expect(api.status.value).toBe('error');
    expect(api.error.value).toBe(failure);
    expect(api.report.value).toBeNull();
    expect(api.isInspecting.value).toBe(false);
    expect(external.signal.aborted).toBe(false);
    expect(mockInspectCsvStream.mock.calls[0][1].signal.aborted).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  test('a completion observer can start a newer inspection without stale publication', async () => {
    const stalled = deferred();
    const firstReport = inspectCsv('id\nfirst');
    mockInspectCsvStream.mockResolvedValueOnce(firstReport).mockReturnValueOnce(stalled.promise);
    let newer!: Promise<any>;
    const api = useImport({ onComplete: () => { newer = api.inspect(source()); } });
    expect(await api.inspect(source())).toBeNull();
    expect(api.status.value).toBe('inspecting');
    expect(api.report.value).toBeNull();
    api.cancel();
    expect(await newer).toBeNull();
  });

  test('synchronous report watchers can reset without an obsolete complete status', async () => {
    const api = useImport();
    const stop = watch(api.report, value => { if (value) api.reset(); }, { flush: 'sync' });
    expect(await api.inspect(source())).toBeNull();
    expect(api.status.value).toBe('idle');
    expect(api.report.value).toBeNull();
    stop();
  });

  test('a synchronous cancellation watcher cannot orphan the inspection it starts', async () => {
    mockInspectCsvStream.mockReturnValue(new Promise(() => {}));
    const api = useImport();
    const first = api.inspect(source());
    let newest!: Promise<any>;
    let started = false;
    const stop = watch(api.status, value => {
      if (value === 'cancelled' && !started) {
        started = true;
        newest = api.inspect(source());
      }
    }, { flush: 'sync' });
    const superseded = api.inspect(source());
    expect(await first).toBeNull();
    expect(await superseded).toBeNull();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(2);
    expect(api.status.value).toBe('inspecting');
    api.cancel();
    expect(await newest).toBeNull();
    expect(mockInspectCsvStream.mock.calls.every(call => call[1].signal.aborted)).toBe(true);
    stop();
  });

  test.each(['progress', 'error'] as const)('initialization stops when clearing %s synchronously resets the composable', async key => {
    const api = useImport();
    if (key === 'error') mockInspectCsvStream.mockRejectedValueOnce(new Error('previous failure'));
    await api.inspect(source());
    expect(api[key].value).not.toBeNull();
    const stop = watch(api[key], value => { if (value === null) api.reset(); }, { flush: 'sync' });
    const acquire = jest.fn(() => source()[Symbol.asyncIterator]());
    expect(await api.inspect({ [Symbol.asyncIterator]: acquire })).toBeNull();
    expect(api.status.value).toBe('idle');
    expect(api.isInspecting.value).toBe(false);
    expect([api.report.value, api.progress.value, api.error.value]).toEqual([null, null, null]);
    expect(acquire).not.toHaveBeenCalled();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(1);
    stop();
  });

  test('initialization cannot overwrite a newer inspection started by a synchronous report watcher', async () => {
    const api = useImport();
    await api.inspect(source());
    const pending = deferred();
    mockInspectCsvStream.mockReturnValueOnce(pending.promise);
    let newest!: Promise<any>;
    const stop = watch(api.report, value => { if (value === null) newest = api.inspect(source()); }, { flush: 'sync' });
    const acquire = jest.fn(() => source()[Symbol.asyncIterator]());
    expect(await api.inspect({ [Symbol.asyncIterator]: acquire })).toBeNull();
    expect(acquire).not.toHaveBeenCalled();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(2);
    expect(api.status.value).toBe('inspecting');
    const result = inspectCsv('id\nnewest');
    pending.resolve(result);
    expect(await newest).toBe(result);
    expect(api.report.value).toBe(result);
    expect(api.status.value).toBe('complete');
    stop();
  });

  test('initialization checks status watchers before acquiring a superseded source', async () => {
    const api = useImport();
    const pending = deferred();
    mockInspectCsvStream.mockReturnValueOnce(pending.promise);
    let newest!: Promise<any>;
    let started = false;
    const stop = watch(api.status, value => {
      if (value === 'inspecting' && !started) {
        started = true;
        newest = api.inspect(source());
      }
    }, { flush: 'sync' });
    const acquire = jest.fn(() => source()[Symbol.asyncIterator]());
    expect(await api.inspect({ [Symbol.asyncIterator]: acquire })).toBeNull();
    expect(acquire).not.toHaveBeenCalled();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(1);
    const result = inspectCsv('id\nnewest');
    pending.resolve(result);
    expect(await newest).toBe(result);
    expect(api.report.value).toBe(result);
    stop();
  });

  test('reset preserves a newer inspection started synchronously by cancellation', async () => {
    const first = deferred();
    const next = deferred();
    mockInspectCsvStream.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
    const api = useImport();
    const old = api.inspect(source());
    let newest!: Promise<any>;
    const stop = watch(api.status, value => { if (value === 'cancelled') newest = api.inspect(source()); }, { flush: 'sync' });
    api.reset();
    expect(await old).toBeNull();
    expect(api.status.value).toBe('inspecting');
    expect(api.isInspecting.value).toBe(true);
    expect(mockInspectCsvStream.mock.calls[0][1].signal.aborted).toBe(true);
    expect(mockInspectCsvStream.mock.calls[1][1].signal.aborted).toBe(false);
    const result = inspectCsv('id\nnewest');
    next.resolve(result);
    expect(await newest).toBe(result);
    expect(api.report.value).toBe(result);
    expect(api.status.value).toBe('complete');
    stop();
  });

  test('reset stops clearing state when a synchronous report watcher starts newer work', async () => {
    const api = useImport();
    await api.inspect(source());
    const next = deferred();
    const event = { bytesRead: 0, charactersRead: 5, recordsRead: 1, done: false };
    mockInspectCsvStream.mockImplementationOnce((_input, options) => {
      void options.onProgress(event);
      return next.promise;
    });
    let newest!: Promise<any>;
    const stop = watch(api.report, value => { if (value === null) newest = api.inspect(source()); }, { flush: 'sync' });
    api.reset();
    expect(api.status.value).toBe('inspecting');
    expect(api.progress.value).toBe(event);
    const result = inspectCsv('id\nnewest');
    next.resolve(result);
    expect(await newest).toBe(result);
    expect(api.status.value).toBe('complete');
    stop();
  });

  test('scope disposal prevents a cancellation watcher from starting new work', async () => {
    const scope = effectScope();
    const api = scope.run(() => adapter.useCsvImport())!;
    mockInspectCsvStream.mockReturnValueOnce(new Promise(() => {}));
    const pending = api.inspect(source());
    const acquire = jest.fn(() => source()[Symbol.asyncIterator]());
    let attempted!: Promise<any>;
    const stop = watch(api.status, value => { if (value === 'cancelled') attempted = api.inspect({ [Symbol.asyncIterator]: acquire }); }, { flush: 'sync' });
    scope.stop();
    expect(await pending).toBeNull();
    expect(await attempted).toBeNull();
    expect(acquire).not.toHaveBeenCalled();
    expect(mockInspectCsvStream).toHaveBeenCalledTimes(1);
    expect(api.status.value).toBe('cancelled');
    stop();
  });

  test('cancellation interrupts a pending error observer and detaches the external signal', async () => {
    const entered = deferred<void>();
    const gate = deferred<void>();
    const external = new AbortController();
    const remove = jest.spyOn(external.signal, 'removeEventListener');
    const failure = new Error('producer');
    mockInspectCsvStream.mockRejectedValue(failure);
    const api = useImport({ signal: external.signal, onError: () => { entered.resolve(); return gate.promise; } });
    const pending = api.inspect(source());
    await entered.promise;
    api.cancel();
    expect(await pending).toBeNull();
    expect(remove).toHaveBeenCalled();
    gate.reject(new Error('late error observer'));
    await flush();
    expect(api.status.value).toBe('cancelled');
    expect(api.error.value).toBe(failure);
  });

  test('legacy upload keeps first-file/data/null semantics but ignores obsolete completions', async () => {
    const old = deferred();
    const latest = deferred();
    mockParseCsvFile.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const onParsed = jest.fn();
    const onError = jest.fn();
    const mounted = mount(() => adapter.useCsvUpload({ onParsed, onError }));
    const first = { name: 'first.csv' } as File;
    const second = { name: 'second.csv' } as File;
    const before = mounted.api.handleFiles([first, second]);
    const after = mounted.api.handleFiles([second]);
    expect(mockParseCsvFile.mock.calls.map(call => call[0])).toEqual([first, second]);
    old.resolve([{ stale: true }]);
    expect(await before).toBeNull();
    expect(mounted.api.isParsing.value).toBe(true);
    const rows = [{ latest: true }];
    latest.resolve(rows);
    expect(await after).toBe(rows);
    expect(onParsed).toHaveBeenCalledTimes(1);
    expect(onParsed).toHaveBeenCalledWith(rows, second);
    expect(await mounted.api.handleFiles(null)).toBeNull();
    mounted.unmount();
  });

  test('legacy upload suppresses errors and finally state writes after unmount', async () => {
    const pendingParse = deferred();
    mockParseCsvFile.mockReturnValue(pendingParse.promise);
    const onError = jest.fn();
    const mounted = mount(() => adapter.useCsvUpload({ onError }));
    const pending = mounted.api.handleFiles([{ name: 'bad.csv' } as File]);
    mounted.unmount();
    pendingParse.reject(new Error('late'));
    expect(await pending).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(mounted.api.error.value).toBeNull();
    expect(mounted.api.isParsing.value).toBe(true);
  });

  test('directive updated binding supersedes old callbacks without replacing its listener', async () => {
    const old = deferred();
    mockParseCsvFile.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ fresh: true }]);
    const oldLoad = jest.fn();
    const newLoad = jest.fn();
    const el: any = { addEventListener: jest.fn(), removeEventListener: jest.fn() };
    adapter.csvUploadDirective.mounted(el, { value: { onLoad: oldLoad } });
    const handler = el.addEventListener.mock.calls[0][1];
    const file = { name: 'test.csv' };
    const stale = handler({ target: { files: [file] } });
    adapter.csvUploadDirective.updated(el, { value: { onLoad: newLoad, options: { delimiter: ';' } } });
    old.resolve([{ stale: true }]);
    await stale;
    expect(oldLoad).not.toHaveBeenCalled();
    await handler({ target: { files: [file] } });
    expect(newLoad).toHaveBeenCalledWith([{ fresh: true }], file);
    expect(mockParseCsvFile.mock.calls[1][1]).toEqual({ delimiter: ';' });
    expect(el.addEventListener).toHaveBeenCalledTimes(1);
    adapter.csvUploadDirective.unmounted(el);
    expect(el.removeEventListener).toHaveBeenCalledWith('change', handler);
    expect(el.__jtcsvCsvUploadState).toBeUndefined();
  });

  test('directive latest selection wins and unmount suppresses late failures', async () => {
    const first = deferred();
    const second = deferred();
    mockParseCsvFile.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const onLoad = jest.fn();
    const onError = jest.fn();
    const el: any = { addEventListener: jest.fn(), removeEventListener: jest.fn() };
    adapter.csvUploadDirective.mounted(el, { value: { onLoad, onError } });
    const handler = el.addEventListener.mock.calls[0][1];
    const event = { target: { files: [{ name: 'test.csv' }] } };
    const old = handler(event);
    const latest = handler(event);
    first.resolve([{ stale: true }]);
    await old;
    expect(onLoad).not.toHaveBeenCalled();
    adapter.csvUploadDirective.unmounted(el);
    second.reject(new Error('late'));
    await latest;
    expect(onError).not.toHaveBeenCalled();
    expect(onLoad).not.toHaveBeenCalled();
  });
});
