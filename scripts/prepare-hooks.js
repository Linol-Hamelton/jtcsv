#!/usr/bin/env node
'use strict';

function shouldPrepare(env = process.env) {
  return env.npm_config_ignore_scripts !== 'true' && env.HUSKY !== '0'
    && !env.CI && env.NODE_ENV !== 'production';
}

async function main() {
  // npm 9's pacote can invoke prepare during pack even with --ignore-scripts.
  if (!shouldPrepare()) return;
  const { default: install } = await import('husky');
  console.log(install());
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { shouldPrepare };
