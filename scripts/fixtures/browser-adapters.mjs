import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createApp, h, nextTick } from 'vue';
import { useCsvImport as useReactImport } from 'jtcsv-react';
import { useCsvImport as useVueImport } from 'jtcsv-vue';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function settled() {
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
}

async function eventually(condition, message, timeoutMs = 3000) {
  const started = performance.now();
  while (!condition()) {
    if (performance.now() - started > timeoutMs) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

function deferredSource() {
  let release;
  let returned = 0;
  let first = true;
  return {
    source: {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (!first) return Promise.resolve({ done: true, value: undefined });
            first = false;
            return new Promise(resolve => { release = resolve; });
          },
          return() { returned++; return Promise.resolve({ done: true, value: undefined }); }
        };
      }
    },
    finish() { release?.({ done: false, value: 'id,name\nold,stale' }); },
    returned: () => returned
  };
}

async function reactFlow() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let api;
  const completed = [];
  function Probe() {
    api = useReactImport({ requiredColumns: ['id', 'name'], onComplete: report => { completed.push(report); } });
    return React.createElement('output', { 'data-kind': 'react' }, api.status);
  }
  flushSync(() => root.render(React.createElement(React.StrictMode, null, React.createElement(Probe))));
  await settled();
  try {
    const report = await api.inspect(new File(['id,name\n001,Alice\n002'], 'input.csv'), { chunkSize: 1 });
    await eventually(() => api.status === 'complete' && !api.isInspecting && api.report === report,
      'React did not render completion');
    assert(report && !report.valid && report.data[0].id === '001', 'React native File report lost preview/diagnostics');
    assert(api.status === 'complete' && !api.isInspecting && api.report === report, 'React did not render completion');
    const old = deferredSource();
    const stale = api.inspect(old.source);
    await settled();
    const latest = await api.inspect(new File(['id,name\nnew,latest'], 'latest.csv'));
    assert(await stale === null, 'React superseded operation must settle as cancelled');
    old.finish();
    await eventually(() => api.report === latest && api.status === 'complete', 'React stale operation overwrote latest report');
    assert(api.report === latest && latest.data[0].id === 'new', 'React stale operation overwrote latest report');
    await eventually(() => old.returned() === 1 && completed.length === 2, 'React stale callback or producer cleanup leak');
    assert(old.returned() === 1 && completed.length === 2, 'React stale callback or producer cleanup leak');
    const pending = deferredSource();
    const cancelled = api.inspect(pending.source);
    await settled();
    api.cancel();
    assert(await cancelled === null, 'React cancellation did not settle');
    pending.finish();
    await eventually(() => api.status === 'cancelled' && pending.returned() === 1, 'React cancel state/cleanup failed');
    assert(api.status === 'cancelled' && pending.returned() === 1, 'React cancel state/cleanup failed');
    api.reset();
    await eventually(() => api.status === 'idle' && api.report === null && api.error === null, 'React reset failed');
    assert(api.status === 'idle' && api.report === null && api.error === null, 'React reset failed');
    const disposed = deferredSource();
    const unmounted = api.inspect(disposed.source);
    await settled();
    flushSync(() => root.unmount());
    assert(await unmounted === null && disposed.returned() === 1, 'React unmount did not cancel its producer');
    disposed.finish();
    await eventually(() => completed.length === 2, 'React called completion after unmount');
    assert(completed.length === 2, 'React called completion after unmount');
    return 'react-native-file-latest-wins-cancel-reset-strictmode-unmount';
  } finally {
    // Calling unmount twice only warns in development, so track the host root.
    if (host.querySelector('output')) flushSync(() => root.unmount());
    host.remove();
  }
}

async function vueFlow() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  let api;
  let mounted = false;
  const completed = [];
  const app = createApp({
    setup() {
      api = useVueImport({ requiredColumns: ['id', 'name'], onComplete: report => { completed.push(report); } });
      return () => h('output', { 'data-kind': 'vue' }, api.status.value);
    }
  });
  app.mount(host);
  mounted = true;
  try {
    const report = await api.inspect(new File(['id,name\n001,Alice\n002'], 'input.csv'), { chunkSize: 1 });
    await settled();
    assert(report && !report.valid && report.data[0].id === '001', 'Vue native File report lost preview/diagnostics');
    assert(api.status.value === 'complete' && !api.isInspecting.value, 'Vue did not render completion');
    const old = deferredSource();
    const stale = api.inspect(old.source);
    await settled();
    const latest = await api.inspect(new File(['id,name\nnew,latest'], 'latest.csv'));
    assert(await stale === null, 'Vue superseded operation must settle as cancelled');
    old.finish();
    await settled();
    assert(api.report.value?.data[0].id === latest.data[0].id, 'Vue stale operation overwrote latest report');
    assert(old.returned() === 1 && completed.length === 2, 'Vue stale callback or producer cleanup leak');
    const pending = deferredSource();
    const cancelled = api.inspect(pending.source);
    await settled();
    api.cancel();
    assert(await cancelled === null, 'Vue cancellation did not settle');
    pending.finish();
    await settled();
    assert(api.status.value === 'cancelled' && pending.returned() === 1, 'Vue cancel state/cleanup failed');
    api.reset();
    await settled();
    assert(api.status.value === 'idle' && api.report.value === null && api.error.value === null, 'Vue reset failed');
    const disposed = deferredSource();
    const unmounted = api.inspect(disposed.source);
    await settled();
    app.unmount();
    mounted = false;
    assert(await unmounted === null && disposed.returned() === 1, 'Vue scope disposal did not cancel its producer');
    disposed.finish();
    await settled();
    assert(completed.length === 2, 'Vue called completion after disposal');
    return 'vue-native-file-latest-wins-cancel-reset-dispose';
  } finally {
    if (mounted) app.unmount();
    host.remove();
  }
}

export async function verifyAdapters() {
  const cases = [];
  cases.push(await reactFlow());
  cases.push(await vueFlow());
  return { cases };
}
