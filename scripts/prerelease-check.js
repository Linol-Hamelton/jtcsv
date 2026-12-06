#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function versionParts(version) {
  assert(typeof version === 'string' && version.length <= 128, 'package.json#version must be a bounded string');
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(version);
  assert(match && match[0] === version && match.slice(1, 4).every(number => Number.isSafeInteger(Number(number))), `Invalid package version: ${version}`);
  if (match[4]) {
    for (const identifier of match[4].split('.')) {
      assert(!/^\d+$/.test(identifier) || identifier === '0' || identifier[0] !== '0', 'Numeric prerelease identifiers may not have leading zeros');
    }
  }
  return { prerelease: match[4], build: match[5] };
}

function checkPrerelease(version, pre) {
  const parsed = versionParts(version);
  if (!parsed.prerelease) {
    assert(pre === null, 'Stable version still has .changeset/pre.json; finish the exit/version step before publishing');
    return 'stable (latest)';
  }
  assert(pre && typeof pre === 'object' && !Array.isArray(pre), 'Prerelease version requires .changeset/pre.json; otherwise it may publish to latest');
  assert.equal(pre.mode, 'pre', 'Prerelease publication requires active pre mode, not exit or an invalid state');
  // Both explicit beta publication and the repository workflow use next.
  assert.equal(pre.tag, 'next', 'This repository publishes prereleases to next; use changeset pre enter next');
  assert.equal(parsed.prerelease.split('.')[0], pre.tag, 'Version prerelease identifier does not match the Changesets tag');
  return 'prerelease (next)';
}

function requestedChannel(args) {
  assert(args.length <= 1 && args.every(arg => ['--channel=stable', '--channel=next'].includes(arg)),
    'Usage: prerelease-check.js [--channel=stable|--channel=next]');
  return args[0]?.slice('--channel='.length);
}

function checkChannel(version, pre, channel) {
  const mode = checkPrerelease(version, pre);
  if (channel !== undefined) {
    assert(channel === 'stable' || channel === 'next', 'Unsupported release channel');
    assert.equal(mode, channel === 'stable' ? 'stable (latest)' : 'prerelease (next)', 'Requested release command does not match the version/channel state');
  }
  return mode;
}

function main(root = path.resolve(__dirname, '..'), args = process.argv.slice(2)) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const file = path.join(root, '.changeset/pre.json');
  const pre = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const mode = checkChannel(pkg.version, pre, requestedChannel(args));
  console.log(`[prerelease:check] OK - version=${pkg.version}, mode=${mode}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[prerelease:check] FAIL - ${error.message}`);
    process.exitCode = 1;
  }
}
module.exports = { checkPrerelease, versionParts, checkChannel, requestedChannel, main };
