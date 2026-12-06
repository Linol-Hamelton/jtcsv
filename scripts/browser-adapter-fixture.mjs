import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildAdapterFixture() {
  const bundle = await rollup({
    input: path.join(root, 'scripts/fixtures/browser-adapters.mjs'),
    plugins: [
      {
        name: 'browser-test-development-mode',
        transform(code) {
          const replaced = code.replaceAll('process.env.NODE_ENV', JSON.stringify('development'))
            .replaceAll('__VUE_OPTIONS_API__', 'true')
            .replaceAll('__VUE_PROD_DEVTOOLS__', 'false')
            .replaceAll('__VUE_PROD_HYDRATION_MISMATCH_DETAILS__', 'false');
          return replaced === code ? null : { code: replaced, map: null };
        }
      },
      resolve({ browser: true, preferBuiltins: false }),
      commonjs()
    ]
  });
  try {
    const output = await bundle.generate({ format: 'es', sourcemap: false });
    if (output.output.length !== 1 || output.output[0].type !== 'chunk') {
      throw new Error('Browser adapter test fixture must be a self-contained in-memory bundle');
    }
    return output.output[0].code;
  } finally { await bundle.close(); }
}
