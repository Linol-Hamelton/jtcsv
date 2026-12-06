#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { npmCommand, run } = require('./verify-installed-packages');

const ROOT = path.resolve(__dirname, '..');
const NAMES = ['jtcsv', 'jtcsv-codemod', 'jtcsv-exceljs', 'jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'];

function registryRequirements(manifests) {
  const requirements = new Map();
  for (const manifest of Object.values(manifests)) {
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) {
      if (!manifests[name]) {
        continue;
      }
      const dependency = manifests[name];
      const key = `${name}@${dependency.version}`;
      if (!requirements.has(key)) {
        requirements.set(key, { name, version: dependency.version, requiredBy: [] });
      }
      requirements.get(key).requiredBy.push(manifest.name);
    }
  }
  return [...requirements.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function verifyRegistryDependency(metadata, requirement) {
  assert(metadata && !Array.isArray(metadata), 'Expected exact registry package metadata');
  assert.equal(metadata.name, requirement.name, 'Registry dependency name mismatch');
  assert.equal(metadata.version, requirement.version, 'Registry dependency version mismatch');
  const repository = typeof metadata.repository === 'string' ? metadata.repository : metadata.repository?.url;
  assert.equal(repository, 'git+https://github.com/Linol-Hamelton/jtcsv.git', 'Registry dependency repository differs from the reviewed project');
  assert(metadata.dist?.integrity && metadata.dist?.tarball, 'Registry dependency has no published artifact');
}

function main(root = ROOT) {
  const manifests = Object.fromEntries(NAMES.map(name => {
    const directory = name === 'jtcsv' ? root : path.join(root, 'packages', name);
    return [name, JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'))];
  }));
  for (const requirement of registryRequirements(manifests)) {
    const invocation = npmCommand(['view', `${requirement.name}@${requirement.version}`, '--json', '--registry=https://registry.npmjs.org/', '--fetch-retries=1', '--fetch-timeout=20000']);
    try {
      const metadata = JSON.parse(run(invocation.command, invocation.args, root, `registry prerequisite ${requirement.name}`, 60000));
      verifyRegistryDependency(metadata, requirement);
      console.log(`[release:registry] ${requirement.name}@${requirement.version} is available for ${requirement.requiredBy.join(', ')}`);
    } catch (error) {
      throw new Error(`Release prerequisite unavailable or invalid: ${requirement.name}@${requirement.version}. Publish and verify the prerequisite separately before a multi-package release; do not rely on concurrent publication.`, { cause: error });
    }
  }
}

if (require.main === module) {
  try {
    main(); 
  } catch (error) {
    console.error(`[release:registry] ${error.message}`); process.exitCode = 1; 
  }
}
module.exports = { registryRequirements, verifyRegistryDependency, main };
