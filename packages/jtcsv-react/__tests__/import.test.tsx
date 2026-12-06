import * as React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { Blob as NodeBlob } from 'node:buffer';
import { TextDecoder, TextEncoder } from 'node:util';
import type {
  CsvImportProgress,
  CsvImportReport,
  CsvImportSource,
  CsvImportStreamOptions,
} from 'jtcsv/import/stream';
import type { UseCsvImportOptions } from '../src/index';

const inspectMock = jest.fn();
const parseFileMock = jest.fn();

jest.mock('jtcsv/import/stream', () => ({
  inspectCsvStream: (...args: unknown[]) => inspectMock(...args),
}));

jest.mock('jtcsv/browser', () => ({
  ...jest.requireActual('jtcsv/browser'),
  parseCsvFile: (...args: unknown[]) => parseFileMock(...args),
}));

const realInspect = jest.requireActual('jtcsv/import/stream').inspectCsvStream;
const implementations: Array<[string, typeof import('../src/index')]> = [
  ['TypeScript source', require('../src/index.tsx')],
  ['published CommonJS', require('../src/index.js')],
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function report(valid = true): CsvImportReport {
  return {
    valid,
    data: valid ? [{ id: '1' }] : [],
    preview: [],
    errors: valid ? [] : [{ code: 'DUPLICATE_HEADER', message: 'Duplicate id', line: 1, column: 2, rowIndex: 0, context: 'id,id' }],
    meta: {
      delimiter: ',', headers: ['id'], originalHeaders: ['id'], recordsRead: 1,
      validRows: valid ? 1 : 0, invalidRows: valid ? 0 : 1,
      previewTruncated: false, errorsTruncated: false, complete: true,
    },
  };
}

const progress: CsvImportProgress = { bytesRead: 8, charactersRead: 8, recordsRead: 1, done: false };

function source(): CsvImportSource {
  return (async function* () { yield 'id\n1\n'; })();
}

function controlled() {
  const calls: Array<{
    source: CsvImportSource;
    options: CsvImportStreamOptions;
    task: ReturnType<typeof deferred<CsvImportReport>>;
  }> = [];
  inspectMock.mockImplementation((input, options) => {
    const task = deferred<CsvImportReport>();
    calls.push({ source: input, options, task });
    return task.promise;
  });
  return calls;
}

beforeAll(() => {
  Object.assign(globalThis, { TextDecoder, TextEncoder });
});

beforeEach(() => {
  inspectMock.mockReset().mockImplementation(realInspect);
  parseFileMock.mockReset();
});

describe.each(implementations)('%s useCsvImport', (_name, lib) => {
  const { useCsvImport } = lib;

  test('has an inert initial state and stable command references', () => {
    const { result, rerender } = renderHook(() => useCsvImport());
    expect(result.current).toMatchObject({
      status: 'idle', report: null, progress: null, error: null, isInspecting: false,
    });
    const { inspect, cancel, reset } = result.current;
    rerender();
    expect(result.current).toMatchObject({ inspect, cancel, reset });
    expect(inspectMock).not.toHaveBeenCalled();
  });

  test('renders on the server without starting an inspection', () => {
    const { renderToString } = require('react-dom/server.node');
    function ImportState() {
      return <span>{useCsvImport().status}</span>;
    }
    expect(renderToString(<ImportState />)).toBe('<span>idle</span>');
    expect(inspectMock).not.toHaveBeenCalled();
  });

  test.each([true, false])('completes with a valid=%s report rather than throwing CSV diagnostics', async valid => {
    const expected = report(valid);
    inspectMock.mockResolvedValue(expected);
    const onComplete = jest.fn();
    const onError = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onComplete, onError }));
    await act(async () => {
      expect(await result.current.inspect(source())).toBe(expected);
    });
    expect(onComplete).toHaveBeenCalledWith(expected);
    expect(onError).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ status: 'complete', report: expected, error: null, isInspecting: false });
  });

  test('merges parser overrides, strips hook callbacks, and chains the caller signal', async () => {
    const calls = controlled();
    const external = new AbortController();
    const baseProgress = jest.fn();
    const overrideProgress = jest.fn();
    const onComplete = jest.fn();
    const { result } = renderHook(() => useCsvImport({
      delimiter: ';', previewRows: 2, signal: external.signal, onProgress: baseProgress, onComplete,
    }));
    let task!: Promise<CsvImportReport | null>;
    act(() => { task = result.current.inspect(source(), { delimiter: ',', onProgress: overrideProgress }); });
    expect(result.current.isInspecting).toBe(true);
    expect(calls[0].options).toMatchObject({ delimiter: ',', previewRows: 2 });
    expect(calls[0].options).not.toHaveProperty('onComplete');
    expect(calls[0].options).not.toHaveProperty('onError');
    expect(calls[0].options.signal).not.toBe(external.signal);
    await act(async () => { await calls[0].options.onProgress!(progress); });
    expect(overrideProgress).toHaveBeenCalledWith(progress);
    expect(baseProgress).not.toHaveBeenCalled();
    expect(result.current.progress).toBe(progress);
    await act(async () => { calls[0].task.resolve(report()); await task; });
    external.abort();
    expect(calls[0].options.signal!.aborted).toBe(false);
    expect(result.current.status).toBe('complete');
  });

  test('awaits progress observers before reading again and completes only after source cleanup', async () => {
    const observer = deferred<void>();
    const cleanup = deferred<void>();
    const next = jest.fn()
      .mockResolvedValueOnce({ done: false, value: 'id,id\n1,2\n' });
    const close = jest.fn(() => cleanup.promise.then(() => ({ done: true as const, value: undefined })));
    const input = { [Symbol.asyncIterator]: () => ({ next, return: close }) };
    const onProgress = jest.fn(event => event.done ? undefined : observer.promise);
    const onComplete = jest.fn();
    const { result } = renderHook(() => useCsvImport({ maxErrors: 1, onProgress, onComplete }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => {
      task = result.current.inspect(input);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    await act(async () => {
      observer.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
    expect(result.current.status).toBe('inspecting');
    await act(async () => {
      cleanup.resolve();
      const completed = await task;
      expect(completed!.valid).toBe(false);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls.map(([event]) => event.done)).toEqual([false, true]);
    expect(result.current.status).toBe('complete');
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('a source cleanup failure is an error, never a successful report', async () => {
    const cleanupFailure = new Error('source cleanup failed');
    const next = jest.fn(async () => ({ done: false, value: 'id,id\n1,2\n' }));
    const close = jest.fn(async () => { throw cleanupFailure; });
    const onComplete = jest.fn();
    const onError = jest.fn();
    const { result } = renderHook(() => useCsvImport({ maxErrors: 1, onComplete, onError }));
    await act(async () => {
      expect(await result.current.inspect({ [Symbol.asyncIterator]: () => ({ next, return: close }) })).toBeNull();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(cleanupFailure);
    expect(result.current).toMatchObject({ status: 'error', error: cleanupFailure, report: null });
  });

  test('an AbortError from a producer without an aborted signal is a real error', async () => {
    const error = new Error('producer AbortError');
    error.name = 'AbortError';
    inspectMock.mockRejectedValue(error);
    const onError = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onError }));
    await act(async () => { expect(await result.current.inspect(source())).toBeNull(); });
    expect(result.current).toMatchObject({ status: 'error', error });
    expect(onError).toHaveBeenCalledWith(error);
  });

  test.each(['resolve', 'reject'] as const)('superseding an inspection suppresses its stale %s and progress', async finish => {
    const calls = controlled();
    const onComplete = jest.fn();
    const onError = jest.fn();
    const onProgress = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onComplete, onError, onProgress }));
    let old!: Promise<CsvImportReport | null>;
    let latest!: Promise<CsvImportReport | null>;
    act(() => { old = result.current.inspect(source()); });
    act(() => { latest = result.current.inspect(source()); });
    expect(calls[0].options.signal!.aborted).toBe(true);
    await act(async () => {
      await calls[0].options.onProgress!(progress);
      if (finish === 'resolve') calls[0].task.resolve(report(false));
      else calls[0].task.reject(new Error('stale failure'));
      expect(await old).toBeNull();
    });
    expect(result.current).toMatchObject({ status: 'inspecting', report: null, progress: null, error: null });
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    const expected = report();
    await act(async () => { calls[1].task.resolve(expected); expect(await latest).toBe(expected); });
    expect(result.current.report).toBe(expected);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  test('manual cancellation aborts pending I/O and returns null without onError', async () => {
    const pending = deferred<IteratorResult<string>>();
    const close = jest.fn(async () => ({ done: true as const, value: undefined }));
    const input = { [Symbol.asyncIterator]: () => ({ next: () => pending.promise, return: close }) };
    const onError = jest.fn();
    const onComplete = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onError, onComplete }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => { task = result.current.inspect(input); await Promise.resolve(); });
    await act(async () => { result.current.cancel(); expect(await task).toBeNull(); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ status: 'cancelled', error: null, report: null, isInspecting: false });
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    pending.resolve({ done: true, value: undefined });
  });

  test.each(['cancel', 'reset', 'unmount', 'supersede'])('settles on %s even if the core does not settle after abort', async action => {
    const calls = controlled();
    const onComplete = jest.fn();
    const onError = jest.fn();
    const { result, unmount } = renderHook(() => useCsvImport({ onComplete, onError }));
    let task!: Promise<CsvImportReport | null>;
    let latest!: Promise<CsvImportReport | null>;
    act(() => { task = result.current.inspect(source()); });
    await act(async () => {
      if (action === 'unmount') unmount();
      else if (action === 'supersede') latest = result.current.inspect(source());
      else result.current[action as 'cancel' | 'reset']();
      expect(await task).toBeNull();
    });
    expect(calls[0].options.signal!.aborted).toBe(true);
    await act(async () => { calls[0].task.reject(new Error('late core rejection')); await Promise.resolve(); });
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    if (action !== 'unmount') {
      expect(result.current.status).toBe(action === 'reset' ? 'idle' : action === 'supersede' ? 'inspecting' : 'cancelled');
    }
    if (latest) {
      await act(async () => { calls[1].task.resolve(report()); await latest; });
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('complete');
    }
  });

  test.each(['supersede', 'reset', 'cancel'])('%s does not overwrite a newer inspection started synchronously by abort cleanup', async action => {
    const calls = controlled();
    const onComplete = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onComplete }));
    let first!: Promise<CsvImportReport | null>;
    let latest!: Promise<CsvImportReport | null>;
    let outer: Promise<CsvImportReport | null> | undefined;
    const latestSource = source();
    act(() => { first = result.current.inspect(source()); });
    calls[0].options.signal!.addEventListener('abort', () => {
      latest = result.current.inspect(latestSource);
    }, { once: true });
    await act(async () => {
      if (action === 'supersede') outer = result.current.inspect(source());
      else result.current[action as 'reset' | 'cancel']();
      expect(await first).toBeNull();
      if (outer) expect(await outer).toBeNull();
    });
    expect(calls).toHaveLength(2);
    expect(calls[1].source).toBe(latestSource);
    expect(calls[1].options.signal!.aborted).toBe(false);
    expect(result.current.status).toBe('inspecting');
    const expected = report();
    await act(async () => {
      calls[0].task.resolve(report(false));
      calls[1].task.resolve(expected);
      expect(await latest).toBe(expected);
    });
    expect(result.current.report).toBe(expected);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  test('real core source destruction can start the newest inspection without being overwritten', async () => {
    const reading = deferred<void>();
    const close = jest.fn(async () => ({ done: true as const, value: undefined }));
    const latestCleanup = jest.fn();
    const latestSource = (async function* () {
      try { yield 'id\n1\n'; }
      finally { latestCleanup(); }
    })();
    const outerAcquire = jest.fn(() => ({ next: async () => ({ done: true as const, value: undefined }) }));
    let latest!: Promise<CsvImportReport | null>;
    const { result } = renderHook(() => useCsvImport());
    const destroy = jest.fn(() => { latest = result.current.inspect(latestSource); });
    const input = {
      [Symbol.asyncIterator]: () => ({
        next: () => { reading.resolve(); return new Promise<IteratorResult<string>>(() => {}); },
        return: close,
      }),
      destroy,
    };
    let first!: Promise<CsvImportReport | null>;
    let outer!: Promise<CsvImportReport | null>;
    await act(async () => { first = result.current.inspect(input); await reading.promise; });
    await act(async () => {
      outer = result.current.inspect({ [Symbol.asyncIterator]: outerAcquire });
      expect(await first).toBeNull();
      expect(await outer).toBeNull();
      expect(await latest).toMatchObject({ valid: true, data: [{ id: '1' }] });
    });
    expect(inspectMock).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(latestCleanup).toHaveBeenCalledTimes(1);
    expect(outerAcquire).not.toHaveBeenCalled();
    expect(result.current.status).toBe('complete');
    expect(result.current.report!.data).toEqual([{ id: '1' }]);
  });

  test.each([true, false])('caller signal cancellation (already aborted=%s) stays silent', async alreadyAborted => {
    const external = new AbortController();
    if (alreadyAborted) external.abort('before inspect');
    const onError = jest.fn();
    const onComplete = jest.fn();
    const pending = deferred<IteratorResult<string>>();
    const input = { [Symbol.asyncIterator]: () => ({ next: () => pending.promise }) };
    const { result } = renderHook(() => useCsvImport({ signal: external.signal, onError, onComplete }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => {
      task = result.current.inspect(input);
      await Promise.resolve();
      if (!alreadyAborted) external.abort('during read');
      expect(await task).toBeNull();
    });
    expect(result.current.status).toBe('cancelled');
    expect(result.current.error).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(inspectMock).toHaveBeenCalledTimes(alreadyAborted ? 0 : 1);
    pending.resolve({ done: true, value: undefined });
  });

  test('per-call signals override the base signal and are detached after an error', async () => {
    const calls = controlled();
    const base = new AbortController();
    const override = new AbortController();
    const remove = jest.spyOn(override.signal, 'removeEventListener');
    const { result } = renderHook(() => useCsvImport({ signal: base.signal }));
    let task!: Promise<CsvImportReport | null>;
    act(() => { task = result.current.inspect(source(), { signal: override.signal }); });
    base.abort();
    expect(calls[0].options.signal!.aborted).toBe(false);
    await act(async () => { calls[0].task.reject(new Error('source failed')); await task; });
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    override.abort();
    expect(result.current.status).toBe('error');
    expect(calls[0].options.signal!.aborted).toBe(false);
    remove.mockRestore();
  });

  test('cancellation interrupts an awaited progress observer and observes its late rejection', async () => {
    const observer = deferred<void>();
    const observed = deferred<void>();
    const onProgress = jest.fn(() => { observed.resolve(); return observer.promise; });
    const onError = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onProgress, onError }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => { task = result.current.inspect(source()); await observed.promise; });
    await act(async () => { result.current.cancel(); expect(await task).toBeNull(); });
    await act(async () => { observer.reject(new Error('late observer error')); await Promise.resolve(); });
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('cancelled');
  });

  test('reset cancels pending work, clears state, and permits another inspection', async () => {
    const calls = controlled();
    const { result } = renderHook(() => useCsvImport());
    let pending!: Promise<CsvImportReport | null>;
    act(() => { pending = result.current.inspect(source()); });
    await act(async () => { await calls[0].options.onProgress!(progress); });
    act(() => { result.current.reset(); });
    expect(calls[0].options.signal!.aborted).toBe(true);
    await act(async () => { calls[0].task.resolve(report()); expect(await pending).toBeNull(); });
    expect(result.current).toMatchObject({ status: 'idle', report: null, progress: null, error: null });
    await act(async () => {
      pending = result.current.inspect(source());
      calls[1].task.resolve(report());
      await pending;
    });
    expect(result.current.status).toBe('complete');
    act(() => { result.current.reset(); });
    expect(result.current).toMatchObject({ status: 'idle', report: null, progress: null, error: null });
  });

  test('unmount aborts work, removes the caller listener and suppresses future callbacks', async () => {
    const calls = controlled();
    const external = new AbortController();
    const remove = jest.spyOn(external.signal, 'removeEventListener');
    const onProgress = jest.fn();
    const onComplete = jest.fn();
    const onError = jest.fn();
    const { result, unmount } = renderHook(() => useCsvImport({ signal: external.signal, onProgress, onComplete, onError }));
    let task!: Promise<CsvImportReport | null>;
    act(() => { task = result.current.inspect(source()); });
    const commands = result.current;
    unmount();
    expect(calls[0].options.signal!.aborted).toBe(true);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    await calls[0].options.onProgress!(progress);
    calls[0].task.reject(new Error('after unmount'));
    expect(await task).toBeNull();
    expect(await commands.inspect(source())).toBeNull();
    commands.reset();
    commands.cancel();
    expect(onProgress).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    remove.mockRestore();
  });

  test('StrictMode cleanup cancels the first effect operation but not the remounted operation', async () => {
    const calls = controlled();
    const onComplete = jest.fn();
    const tasks: Array<Promise<CsvImportReport | null>> = [];
    const wrapper = ({ children }: { children: React.ReactNode }) => <React.StrictMode>{children}</React.StrictMode>;
    const { result } = renderHook(() => {
      const hook = useCsvImport({ onComplete });
      React.useEffect(() => { tasks.push(hook.inspect(source())); }, [hook.inspect]);
      return hook;
    }, { wrapper });
    expect(calls).toHaveLength(2);
    expect(calls[0].options.signal!.aborted).toBe(true);
    expect(calls[1].options.signal!.aborted).toBe(false);
    await act(async () => {
      calls[0].task.resolve(report(false));
      calls[1].task.resolve(report());
      expect(await tasks[0]).toBeNull();
      expect(await tasks[1]).not.toBeNull();
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('complete');
  });

  test('a stable inspect command snapshots current parser options and callbacks on each call', async () => {
    const calls = controlled();
    const oldComplete = jest.fn();
    const nextComplete = jest.fn();
    const oldError = jest.fn();
    const nextError = jest.fn();
    const { result, rerender } = renderHook((options: UseCsvImportOptions) => useCsvImport(options), {
      initialProps: { delimiter: ';', onComplete: oldComplete, onError: oldError },
    });
    const inspect = result.current.inspect;
    rerender({ delimiter: '|', onComplete: nextComplete, onError: nextError });
    let task!: Promise<CsvImportReport | null>;
    act(() => { task = inspect(source()); });
    expect(calls[0].options.delimiter).toBe('|');
    await act(async () => { calls[0].task.resolve(report()); await task; });
    expect(nextComplete).toHaveBeenCalledTimes(1);
    expect(oldComplete).not.toHaveBeenCalled();
    act(() => { task = inspect(source()); });
    rerender({ delimiter: ',', onComplete: oldComplete, onError: oldError });
    await act(async () => { calls[1].task.reject('source failed'); await task; });
    expect(nextError).toHaveBeenCalledWith(expect.objectContaining({ message: 'source failed' }));
    expect(oldError).not.toHaveBeenCalled();
    act(() => { task = inspect(source()); });
    expect(calls[2].options.delimiter).toBe(',');
    await act(async () => { calls[2].task.reject('latest source failed'); await task; });
    expect(oldError).toHaveBeenCalledWith(expect.objectContaining({ message: 'latest source failed' }));
  });

  test.each(['source', 'progress', 'complete'] as const)('normalizes and reports a %s failure, awaiting onError', async failure => {
    const errorHandled = deferred<void>();
    const onError = jest.fn(() => errorHandled.promise);
    const onComplete = jest.fn(() => { if (failure === 'complete') throw 'complete failed'; });
    const onProgress = jest.fn(() => { if (failure === 'progress') throw 'progress failed'; });
    const input = (async function* () {
      if (failure === 'source') throw 'source failed';
      yield 'id\n1\n';
    })();
    const { result } = renderHook(() => useCsvImport({ onError, onComplete, onProgress }));
    let settled = false;
    let task!: Promise<CsvImportReport | null>;
    await act(async () => {
      task = result.current.inspect(input).then(value => { settled = true; return value; });
      for (let step = 0; step < 30; step++) await Promise.resolve();
    });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: `${failure} failed` }));
    expect(settled).toBe(false);
    expect(result.current).toMatchObject({ status: 'error', report: null, isInspecting: false });
    expect(result.current.error).toBeInstanceOf(Error);
    await act(async () => { errorHandled.resolve(); expect(await task).toBeNull(); });
  });

  test('onError rejection propagates to the returned promise while retaining the original failure state', async () => {
    const failure = new Error('source');
    const observerFailure = new Error('error observer');
    inspectMock.mockRejectedValue(failure);
    const onError = jest.fn(async () => { throw observerFailure; });
    const { result } = renderHook(() => useCsvImport({ onError }));
    await act(async () => {
      await expect(result.current.inspect(source())).rejects.toBe(observerFailure);
    });
    expect(result.current).toMatchObject({ status: 'error', error: failure, report: null });
  });

  test.each(['sync', 'async'])('preserves the exact %s non-Error onError failure while current', async stage => {
    const reason = { callback: 'failed' };
    inspectMock.mockRejectedValue(new Error('source'));
    const onError = stage === 'sync'
      ? () => { throw reason; }
      : async () => { throw reason; };
    const { result } = renderHook(() => useCsvImport({ onError }));
    await act(async () => { await expect(result.current.inspect(source())).rejects.toBe(reason); });
    expect(result.current.status).toBe('error');
    expect(result.current.error!.message).toBe('source');
  });

  test('does not commit completion when cancelled during an awaited onComplete callback', async () => {
    inspectMock.mockResolvedValue(report());
    const completion = deferred<void>();
    const onError = jest.fn();
    const { result } = renderHook(() => useCsvImport({ onComplete: () => completion.promise, onError }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => { task = result.current.inspect(source()); await Promise.resolve(); });
    expect(result.current.status).toBe('inspecting');
    act(() => { result.current.cancel(); });
    await act(async () => { completion.reject(new Error('late callback')); expect(await task).toBeNull(); });
    expect(result.current.status).toBe('cancelled');
    expect(onError).not.toHaveBeenCalled();
  });

  test.each([
    ['complete', 'cancel'], ['complete', 'reset'], ['complete', 'unmount'], ['complete', 'supersede'],
    ['error', 'cancel'], ['error', 'reset'], ['error', 'unmount'], ['error', 'supersede'],
  ])('interrupts a pending %s callback on %s without waiting for that callback', async (stage, action) => {
    const callback = deferred<void>();
    const entered = deferred<void>();
    const observer = jest.fn(() => { entered.resolve(); return callback.promise; });
    if (stage === 'complete') inspectMock.mockResolvedValue(report());
    else inspectMock.mockRejectedValue(new Error('source failed'));
    const { result, unmount } = renderHook(() => useCsvImport(
      stage === 'complete' ? { onComplete: observer } : { onError: observer }
    ));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => { task = result.current.inspect(source()); await entered.promise; });
    let latest!: Promise<CsvImportReport | null>;
    const next = deferred<CsvImportReport>();
    await act(async () => {
      if (action === 'unmount') unmount();
      else if (action === 'supersede') {
        inspectMock.mockReturnValueOnce(next.promise);
        latest = result.current.inspect(source());
      } else result.current[action as 'cancel' | 'reset']();
      expect(await task).toBeNull();
    });
    const expectedStatus = action === 'reset' ? 'idle' : action === 'supersede' ? 'inspecting' : 'cancelled';
    if (action !== 'unmount') expect(result.current.status).toBe(expectedStatus);
    await act(async () => { callback.reject(new Error('late observer failure')); await Promise.resolve(); });
    expect(observer).toHaveBeenCalledTimes(1);
    if (latest) {
      await act(async () => { result.current.cancel(); next.resolve(report()); expect(await latest).toBeNull(); });
    }
  });

  test('does not become complete until an asynchronous onComplete callback succeeds', async () => {
    const expected = report();
    inspectMock.mockResolvedValue(expected);
    const completion = deferred<void>();
    const { result } = renderHook(() => useCsvImport({ onComplete: () => completion.promise }));
    let task!: Promise<CsvImportReport | null>;
    await act(async () => { task = result.current.inspect(source()); await Promise.resolve(); });
    expect(result.current).toMatchObject({ status: 'inspecting', report: null });
    await act(async () => { completion.resolve(); expect(await task).toBe(expected); });
    expect(result.current).toMatchObject({ status: 'complete', report: expected });
  });

  test('reentrant onComplete starting another inspection cannot commit the earlier report', async () => {
    const calls = controlled();
    let latest!: Promise<CsvImportReport | null>;
    const onComplete = jest.fn(() => {
      if (onComplete.mock.calls.length === 1) latest = result.current.inspect(source());
    });
    const { result } = renderHook(() => useCsvImport({ onComplete }));
    let first!: Promise<CsvImportReport | null>;
    act(() => { first = result.current.inspect(source()); });
    await act(async () => { calls[0].task.resolve(report(false)); expect(await first).toBeNull(); });
    expect(result.current).toMatchObject({ status: 'inspecting', report: null });
    expect(calls[1].options.signal!.aborted).toBe(false);
    const expected = report();
    await act(async () => { calls[1].task.resolve(expected); expect(await latest).toBe(expected); });
    expect(result.current.report).toBe(expected);
  });

  test('inspects a real sliced UTF-8 Blob and a chunked text source using the universal core', async () => {
    const content = 'id,name\r\n1,caf\u00e9\r\n2,"multi\nline"\r\n';
    const blob = new NodeBlob([content], { type: 'text/csv' });
    const slice = jest.spyOn(blob, 'slice');
    const onProgress = jest.fn();
    const { result } = renderHook(() => useCsvImport({ chunkSize: 1, previewRows: 1, onProgress }));
    let binary!: CsvImportReport;
    await act(async () => {
      binary = (await result.current.inspect(blob as unknown as Blob))!;
    });
    expect(binary.valid).toBe(true);
    expect(binary.data).toEqual([{ id: '1', name: 'caf\u00e9' }]);
    expect(binary.meta).toMatchObject({ recordsRead: 2, previewTruncated: true, complete: true });
    expect(slice).toHaveBeenCalledTimes(blob.size);
    expect(result.current.progress).toMatchObject({ done: true, bytesRead: blob.size, totalBytes: blob.size });
    const input = (async function* () {
      yield content.slice(0, 5);
      yield content.slice(5, 23);
      yield content.slice(23);
    })();
    await act(async () => {
      expect(await result.current.inspect(input)).toEqual(binary);
    });
    expect(result.current.progress!.bytesRead).toBe(0);
    expect(result.current.progress).not.toHaveProperty('totalBytes');
    slice.mockRestore();
  });
});

describe.each(implementations)('%s legacy regressions', (_name, lib) => {
  test('an older upload does not clear a newer parsing state or deliver stale callbacks', async () => {
    const older = deferred<any[]>();
    const latest = deferred<any[]>();
    parseFileMock.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise);
    const onParsed = jest.fn();
    const onError = jest.fn();
    const { result } = renderHook(() => lib.useCsvUpload({ onParsed, onError }));
    let first!: Promise<any[]>;
    let second!: Promise<any[]>;
    act(() => { first = result.current.handleFiles([new File([''], 'old.csv')]); });
    act(() => { second = result.current.handleFiles([new File([''], 'new.csv')]); });
    await act(async () => { older.reject(new Error('old error')); expect(await first).toEqual([]); });
    expect(result.current.isParsing).toBe(true);
    expect(result.current.error).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    const rows = [{ latest: true }];
    await act(async () => { latest.resolve(rows); expect(await second).toEqual(rows); });
    expect(onParsed).toHaveBeenCalledTimes(1);
    expect(onParsed).toHaveBeenCalledWith(rows);
    expect(result.current.isParsing).toBe(false);
  });

  test('unmounted uploads retain their array result but suppress callbacks', async () => {
    const pending = deferred<any[]>();
    parseFileMock.mockReturnValueOnce(pending.promise);
    const onParsed = jest.fn();
    const onError = jest.fn();
    const { result, unmount } = renderHook(() => lib.useCsvUpload({ onParsed, onError }));
    let task!: Promise<any[]>;
    act(() => { task = result.current.handleFiles([new File([''], 'upload.csv')]); });
    unmount();
    const rows = [{ id: 1 }];
    pending.resolve(rows);
    expect(await task).toEqual(rows);
    expect(onParsed).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  test('a stale successful upload retains its return rows but cannot replace the latest callback', async () => {
    const older = deferred<any[]>();
    const latest = deferred<any[]>();
    parseFileMock.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise);
    const onParsed = jest.fn();
    const { result } = renderHook(() => lib.useCsvUpload({ onParsed }));
    let first!: Promise<any[]>;
    let second!: Promise<any[]>;
    act(() => { first = result.current.handleFiles([new File([''], 'old.csv')]); });
    act(() => { second = result.current.handleFiles([new File([''], 'new.csv')]); });
    const expected = [{ id: 'latest' }];
    await act(async () => { latest.resolve(expected); await second; });
    await act(async () => { older.resolve([{ id: 'old' }]); expect(await first).toEqual([{ id: 'old' }]); });
    expect(onParsed).toHaveBeenCalledTimes(1);
    expect(onParsed).toHaveBeenCalledWith(expected);
    expect(result.current.isParsing).toBe(false);
  });

  test.each(['Enter', ' '])('dropzone activates the file input on %s and prevents the default action', key => {
    render(<lib.CsvDropZone />);
    const input = screen.getByTestId('jtcsv-react-file-input');
    const click = jest.spyOn(input, 'click').mockImplementation(() => {});
    expect(fireEvent.keyDown(screen.getByRole('button'), { key })).toBe(false);
    expect(click).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' });
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });
});
