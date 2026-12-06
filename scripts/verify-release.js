#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/* eslint-disable no-control-regex -- reject control characters in untrusted paths */
'use strict';

/**
 * Read-only post-publish verification of the root jtcsv release.
 * Usage: node scripts/verify-release.js [exact-version] [--require-provenance]
 *
 * Only npm config/view and local pack --ignore-scripts are run. No install,
 * publish, build, extraction, or lifecycle execution is performed. Scratch
 * tarballs/cache live outside the repository and are removed on success/failure.
 * Tar/gzip timestamps and ownership are ignored, not file bytes or executable
 * bits. Registry signatures are verified independently of provenance metadata;
 * --require-provenance requires SLSA metadata, NOT cryptographic proof of it.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { createHash, createPublicKey, verify: verifySignature } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { TextDecoder: Utf8Decoder } = require('node:util');

const ROOT = path.resolve(__dirname, '..');
const REGISTRY = 'https://registry.npmjs.org/';
const OWNER = 'fomenkoruslan';
const MAX_COMPRESSED = 32 * 1024 * 1024;
const MAX_UNPACKED = 64 * 1024 * 1024;
const MAX_ENTRIES = 10000;
const JSON_LIMIT = 1024 * 1024;
const TIMEOUT = 30000;
const utf8 = new Utf8Decoder('utf-8', { fatal: true });

function exactVersion(value) {
  assert(typeof value === 'string' && value.length <= 128, 'Expected an exact semantic version');
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
  assert(match && match[0] === value && match.slice(1, 4).every(n => Number.isSafeInteger(Number(n))) &&
    (!match[4] || match[4].split('.').every(n => !/^\d+$/.test(n) || n === '0' || !n.startsWith('0'))),
  'Expected an exact semantic version, not a tag, range, URL, or npm option');
  return value;
}

function parseArgs(args, defaultVersion) {
  const versions = args.filter(arg => arg !== '--require-provenance');
  assert(versions.length <= 1 && args.filter(arg => arg === '--require-provenance').length <= 1,
    'Usage: verify-release.js [exact-version] [--require-provenance]');
  return { version: exactVersion(versions[0] ?? defaultVersion), requireProvenance: args.includes('--require-provenance') };
}

function publicUrl(value) {
  // Validate the unnormalised path too: URL() erases dot segments. No encoded
  // paths, credentials, query strings, alternate ports, or foreign redirects.
  assert(typeof value === 'string' && value.length <= 2048 && !/[\s\\%\x00-\x1f\x7f]/.test(value), 'Unsafe registry URL');
  const match = /^https:\/\/registry\.npmjs\.org(?::443)?(\/[^?#]*)$/i.exec(value);
  assert(match && !match[1].slice(1).split('/').some(part => part === '.' || part === '..') && !match[1].includes('//'),
    'Only the public HTTPS npm registry is permitted');
  return new URL(value);
}

function sha512Digests(integrity) {
  assert(typeof integrity === 'string' && integrity.length <= 4096 && integrity.trim(), 'Missing dist.integrity SHA-512 SRI');
  const digests = [];
  for (const token of integrity.trim().split(/\s+/)) {
    const match = /^(sha1|sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/.exec(token);
    assert(match, 'Malformed dist.integrity SRI');
    const digest = Buffer.from(match[2], 'base64');
    const bytes = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 }[match[1]];
    assert(digest.length === bytes && digest.toString('base64') === match[2], 'Malformed dist.integrity digest');
    if (match[1] === 'sha512') {
      digests.push(digest);
    }
  }
  assert(digests.length > 0, 'dist.integrity must contain SHA-512 SRI');
  return digests;
}

function verifyIntegrity(bytes, dist) {
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_COMPRESSED, 'Tarball exceeds compressed byte limit or is empty');
  const digest = createHash('sha512').update(bytes).digest();
  assert(sha512Digests(dist.integrity).some(expected => expected.equals(digest)), 'Tarball SHA-512 integrity mismatch');
  if (dist.shasum !== undefined) {
    assert(typeof dist.shasum === 'string' && /^[a-f0-9]{40}$/i.test(dist.shasum), 'Malformed dist.shasum');
    assert.equal(createHash('sha1').update(bytes).digest('hex'), dist.shasum.toLowerCase(), 'Tarball SHA-1 shasum mismatch');
  }
}

function verifyMetadata(metadata, version) {
  exactVersion(version);
  assert(metadata && !Array.isArray(metadata), 'Expected one registry version object');
  assert.equal(metadata.name, 'jtcsv', 'Registry returned the wrong package');
  assert.equal(metadata.version, version, 'Registry returned the wrong exact version');
  // npm view normalises registry person objects into "name <email>" strings.
  assert(Array.isArray(metadata.maintainers) && metadata.maintainers.some(person => typeof person === 'string'
    ? new RegExp(`^${OWNER}(?: <[^<>\\r\\n]+>)?$`).test(person) : person?.name === OWNER), 'Expected npm owner is not a maintainer');
  assert(/^(?:git\+)?https:\/\/github\.com\/Linol-Hamelton\/jtcsv(?:\.git)?\/?$/i.test(metadata.repository?.url || ''),
    'Unexpected release repository');
  const dist = metadata.dist;
  assert(dist && typeof dist === 'object', 'Missing registry dist metadata');
  const tarball = publicUrl(dist.tarball);
  assert.equal(tarball.pathname, `/jtcsv/-/jtcsv-${version}.tgz`, 'Unexpected registry tarball path');
  sha512Digests(dist.integrity);
  if (dist.shasum !== undefined) {
    assert(typeof dist.shasum === 'string' && /^[a-f0-9]{40}$/i.test(dist.shasum), 'Malformed dist.shasum');
  }
  return metadata;
}

function provenanceMetadata(dist, required = false) {
  const attestation = dist.attestations;
  if (attestation === null || attestation === undefined) {
    assert(!required, 'Required provenance metadata is missing (registry signatures are not provenance)');
    return 'not present; registry signatures are not provenance attestations';
  }
  const url = publicUrl(attestation.url);
  assert(url.pathname.startsWith('/-/npm/v1/attestations/'), 'Unexpected provenance metadata URL');
  assert(['https://slsa.dev/provenance/v0.2', 'https://slsa.dev/provenance/v1'].includes(attestation.provenance?.predicateType),
    'Unrecognised SLSA provenance predicateType');
  return `${url.href} (${attestation.provenance.predicateType}); metadata present, attestation NOT cryptographically verified`;
}

function verifyRegistrySignatures(metadata, keyDocument, now = Date.now()) {
  const signatures = metadata.dist.signatures;
  assert(Array.isArray(signatures) && signatures.length > 0 && signatures.length <= 32, 'No valid registry signatures in dist');
  assert(Array.isArray(keyDocument?.keys) && keyDocument.keys.length <= 32, 'Malformed registry key document');
  const message = Buffer.from(`${metadata.name}@${metadata.version}:${metadata.dist.integrity}`, 'utf8');
  for (const signature of signatures) {
    assert(signature && typeof signature.keyid === 'string' && typeof signature.sig === 'string' &&
      signature.sig.length <= 512 && /^[A-Za-z0-9+/]+={0,2}$/.test(signature.sig), 'Malformed registry signature');
    const key = keyDocument.keys.find(candidate => candidate.keyid === signature.keyid);
    assert(key, 'No trusted npm registry key for signature');
    assert(key.keytype === 'ecdsa-sha2-nistp256' && key.scheme === 'ecdsa-sha2-nistp256', 'Unsupported registry signature key');
    assert(key.expires === null || (typeof key.expires === 'string' && Date.parse(key.expires) > now), 'Registry signature key is expired or has invalid expiry');
    assert(typeof key.key === 'string' && key.key.length <= 1024 && /^[A-Za-z0-9+/]+={0,2}$/.test(key.key), 'Malformed registry public key');
    const publicKey = createPublicKey({ key: Buffer.from(key.key, 'base64'), format: 'der', type: 'spki' });
    assert(publicKey.asymmetricKeyType === 'ec' && publicKey.asymmetricKeyDetails?.namedCurve === 'prime256v1', 'Expected a P-256 registry public key');
    assert(verifySignature('sha256', message, publicKey, Buffer.from(signature.sig, 'base64')), 'npm registry signature verification failed');
  }
  return signatures.length;
}

function download(value, { maxBytes = MAX_COMPRESSED, timeoutMs = TIMEOUT } = {}) {
  publicUrl(value);
  assert(Number.isInteger(maxBytes) && maxBytes > 0 && maxBytes <= MAX_COMPRESSED, 'Invalid download byte limit');
  assert(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= TIMEOUT, 'Invalid download timeout');
  return new Promise((resolve, reject) => {
    let activeRequest;
    let activeResponse;
    let settled = false;
    const finish = (error, bytes) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        activeResponse?.destroy();
        activeRequest?.destroy();
        reject(error);
      } else {
        resolve(bytes);
      }
    };
    // One deadline for DNS, TLS, redirects and the complete response, not an
    // inactivity timer that an indefinitely slow sender could keep resetting.
    const timer = setTimeout(() => finish(new Error('Registry download timed out')), timeoutMs);
    const visit = (target, redirects) => {
      try {
        const url = publicUrl(target);
        activeRequest = https.get(url, {
          headers: { 'Accept-Encoding': 'identity' }, rejectUnauthorized: true, minVersion: 'TLSv1.2'
        }, response => {
          if (settled) {
            response.destroy();
            return;
          }
          activeResponse = response;
          response.on('error', error => finish(error));
          if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
            try {
              assert(redirects < 3, 'Too many registry redirects');
              const location = response.headers.location;
              assert(typeof location === 'string' && !/[\\%\s\x00-\x1f\x7f]/.test(location) &&
                !location.split(/[/?#]/).some(part => part === '.' || part === '..'), 'Unsafe registry redirect');
              const next = publicUrl(new URL(location, url).href);
              response.destroy();
              visit(next.href, redirects + 1);
            } catch (error) {
              finish(error);
            }
            return;
          }
          try {
            assert.equal(response.statusCode, 200, `Registry download returned HTTP ${response.statusCode}`);
            assert(!response.headers['content-encoding'] || response.headers['content-encoding'] === 'identity', 'Unexpected HTTP content encoding');
            const length = response.headers['content-length'];
            assert(length === undefined || (typeof length === 'string' && /^\d+$/.test(length) && Number(length) <= maxBytes), 'Registry response exceeds byte limit');
            const chunks = [];
            let size = 0;
            response.on('data', chunk => {
              if (settled) {
                return;
              }
              size += chunk.length;
              if (size > maxBytes) {
                finish(new Error('Registry response exceeds byte limit'));
              } else {
                chunks.push(chunk);
              }
            });
            response.on('aborted', () => finish(new Error('Registry response was aborted')));
            response.on('end', () => {
              if (length !== undefined && size !== Number(length)) {
                finish(new Error('Registry response length mismatch'));
              } else {
                finish(null, Buffer.concat(chunks, size));
              }
            });
          } catch (error) {
            finish(error);
          }
        });
        activeRequest.on('error', error => finish(error));
      } catch (error) {
        finish(error);
      }
    };
    visit(value, 0);
  });
}

function tarNumber(header, start, length) {
  const field = header.subarray(start, start + length).toString('latin1').replace(/\0.*$/, '').trim();
  assert(/^[0-7]+$/.test(field), 'Invalid or unsupported tar numeric field');
  const value = Number.parseInt(field, 8);
  assert(Number.isSafeInteger(value), 'Tar numeric field exceeds safe integer range');
  return value;
}

function tarString(header, start, length) {
  const bytes = header.subarray(start, start + length);
  const nul = bytes.indexOf(0);
  assert(nul < 0 || bytes.subarray(nul).every(byte => byte === 0), 'Invalid tar string padding');
  return utf8.decode(nul < 0 ? bytes : bytes.subarray(0, nul));
}

function paxRecords(bytes) {
  const values = Object.create(null);
  for (let offset = 0; offset < bytes.length;) {
    const space = bytes.indexOf(32, offset);
    assert(space > offset, 'Malformed PAX record length');
    const field = bytes.subarray(offset, space).toString('latin1');
    assert(/^[1-9]\d*$/.test(field), 'Malformed PAX record length');
    const length = Number(field);
    const end = offset + length;
    assert(Number.isSafeInteger(length) && end <= bytes.length && end > space + 2 && bytes[end - 1] === 10, 'Truncated PAX record');
    const record = utf8.decode(bytes.subarray(space + 1, end - 1));
    const equal = record.indexOf('=');
    const key = record.slice(0, equal);
    assert(equal > 0 && /^[A-Za-z0-9_.-]+$/.test(key) && !Object.hasOwn(values, key), 'Invalid or duplicate PAX key');
    assert(['path', 'size', 'mtime', 'atime', 'ctime', 'uid', 'gid', 'uname', 'gname', 'dev', 'ino', 'nlink', 'comment', 'charset', 'hdrcharset'].includes(key),
      'Unsupported PAX entry semantics');
    values[key] = record.slice(equal + 1);
    offset = end;
  }
  return values;
}

function packagePath(name, directory) {
  assert(typeof name === 'string' && !/[\\:\x00-\x1f\x7f]/.test(name), 'Unsafe tar entry path');
  if (directory && name.endsWith('/')) {
    name = name.slice(0, -1);
  }
  const parts = name.split('/');
  assert(parts[0] === 'package' && (directory || parts.length > 1) && parts.every(part =>
    part && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
  'Unsafe tar entry path or missing package/ prefix');
  return parts.slice(1).join('/');
}

function tarManifest(archive) {
  assert(Buffer.isBuffer(archive) && archive.length > 0 && archive.length <= MAX_COMPRESSED, 'Tarball exceeds compressed byte limit or is empty');
  const tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED });
  assert(tar.length >= 1024 && tar.length % 512 === 0, 'Truncated tar archive');
  const files = new Map();
  const seen = new Map();
  const parents = new Set();
  let nextPax;
  let longName;
  let packageJson;
  let entries = 0;
  for (let offset = 0; offset < tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) {
      assert(offset + 1024 <= tar.length && tar.subarray(offset).every(byte => byte === 0), 'Invalid tar end marker or trailing data');
      assert(!longName && !nextPax, 'Dangling tar extension header');
      assert(files.size > 0 && packageJson, 'Tarball has no package.json');
      return { files, packageJson };
    }
    assert(++entries <= MAX_ENTRIES, 'Tar entry count exceeds limit');
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    assert.equal(tarNumber(header, 148, 8), checksum, 'Tar header checksum mismatch');
    const magic = tarString(header, 257, 6);
    assert(magic === '' || magic === 'ustar' || magic === 'ustar ', 'Unsupported tar format');
    const type = String.fromCharCode(header[156]);
    const extension = ['x', 'g', 'L'].includes(type);
    assert(extension || ['\0', '0', '5'].includes(type), 'Unsupported tar entry type (links and special files are forbidden)');
    assert.equal(tarString(header, 157, 100), '', 'Tar linkname must be empty for every accepted entry type');
    // npm's precedence differs for stacked PAX/GNU headers. Accept only one
    // local extension per entry rather than infer an ambiguous installed path.
    assert(!extension || (!nextPax && !longName), 'Ambiguous tar extension headers');
    const attributes = Object.assign(Object.create(null), nextPax);
    for (const key of Object.keys(attributes)) {
      if (attributes[key] === '') {
        delete attributes[key];
      }
    }
    let size = tarNumber(header, 124, 12);
    if (!extension && attributes.size !== undefined) {
      assert(/^(0|[1-9]\d*)$/.test(attributes.size), 'Invalid PAX size');
      size = Number(attributes.size);
    }
    assert(Number.isSafeInteger(size) && size >= 0 && size <= MAX_UNPACKED, 'Tar entry exceeds byte limit');
    const start = offset + 512;
    const end = start + size;
    offset = start + Math.ceil(size / 512) * 512;
    assert(offset <= tar.length, 'Truncated tar entry');
    assert(tar.subarray(end, offset).every(byte => byte === 0), 'Invalid tar entry padding');
    const bytes = tar.subarray(start, end);
    if (type === 'x') {
      nextPax = paxRecords(bytes);
    } else if (type === 'g') {
      const globalPax = paxRecords(bytes);
      // npm does not apply global paths. Global size also changes framing in
      // some readers, so permit only non-content metadata such as mtime/uid.
      assert(!Object.hasOwn(globalPax, 'path') && !Object.hasOwn(globalPax, 'size'), 'Global PAX path/size overrides are forbidden');
    } else if (type === 'L') {
      assert(bytes.length > 1 && bytes[bytes.length - 1] === 0 && !bytes.subarray(0, -1).includes(0), 'Malformed GNU long path');
      longName = utf8.decode(bytes.subarray(0, -1));
    } else {
      // Old GNU headers use this area for timestamps, not the USTAR prefix.
      const prefix = magic === 'ustar' ? tarString(header, 345, 155) : '';
      const name = attributes.path ?? longName ?? `${prefix ? `${prefix}/` : ''}${tarString(header, 0, 100)}`;
      const directory = type === '5';
      const relative = packagePath(name, directory);
      assert(!seen.has(relative), `Duplicate tar entry: ${relative}`);
      assert(directory || !parents.has(relative), `Tar file/directory collision: ${relative}`);
      for (let parent = path.posix.dirname(relative); parent !== '.'; parent = path.posix.dirname(parent)) {
        assert(seen.get(parent) !== 'file', `Tar file/directory collision: ${parent}`);
        parents.add(parent);
      }
      seen.set(relative, directory ? 'directory' : 'file');
      if (directory) {
        assert.equal(size, 0, 'Tar directory contains file data');
      } else {
        const mode = tarNumber(header, 100, 8);
        assert(mode <= 0o777, 'Unsupported tar special permission bits');
        files.set(relative, { size, sha256: createHash('sha256').update(bytes).digest('hex'), executable: mode & 0o111 });
        if (relative === 'package.json') {
          assert(size <= JSON_LIMIT, 'package.json exceeds byte limit');
          packageJson = JSON.parse(utf8.decode(bytes));
        }
      }
      nextPax = undefined;
      longName = undefined;
    }
  }
  throw new Error('Tar archive is missing its end marker');
}

function compareManifests(local, remote) {
  const differences = [];
  for (const [name, expected] of local) {
    const actual = remote.get(name);
    if (!actual) {
      differences.push(`missing remote file: ${name}`);
    } else {
      if (expected.size !== actual.size || expected.sha256 !== actual.sha256) {
        differences.push(`content changed: ${name}`);
      }
      if (expected.executable !== actual.executable) {
        differences.push(`executable bits changed: ${name}`);
      }
    }
  }
  for (const name of remote.keys()) {
    if (!local.has(name)) {
      differences.push(`extra remote file: ${name}`);
    }
  }
  assert(differences.length === 0, `Tarball contents differ (${differences.length}): ${differences.slice(0, 20).join('; ')}`);
}

function npmCommand(args, env = process.env) {
  // Node's npm JS entrypoint preserves literal arguments on Windows too.
  const candidates = [env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')];
  for (const directory of (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(directory, 'node_modules/npm/bin/npm-cli.js'), path.resolve(directory, '../lib/node_modules/npm/bin/npm-cli.js'));
  }
  const cli = candidates.find(file => file && !/^[/\\]{2}/.test(file) && path.basename(file) === 'npm-cli.js' && fs.existsSync(file));
  assert(cli, 'Cannot find npm-cli.js; run with npm run verify:release');
  const localCli = fs.realpathSync(cli);
  assert(!/^[/\\]{2}/.test(localCli), 'Network npm entrypoints are not supported');
  return { command: process.execPath, args: [localCli, ...args] };
}

function runNpm(args, cwd, scratch) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH|npm_config_(?:workspace|workspaces|prefix|global|ignore_scripts|dry_run|cache))$/i.test(key)) {
      delete env[key];
    }
  }
  Object.assign(env, { npm_config_ignore_scripts: 'true', npm_config_workspaces: 'false', npm_config_global: 'false',
    npm_config_dry_run: 'false', npm_config_cache: path.join(scratch, 'cache'), npm_config_update_notifier: 'false', HUSKY: '0' });
  const invocation = npmCommand(args);
  try {
    return execFileSync(invocation.command, invocation.args, { cwd, env, shell: false, windowsHide: true,
      timeout: 90000, killSignal: 'SIGKILL', maxBuffer: 8 * JSON_LIMIT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    // Do not dump npm's environment/config or credentials from error output.
    throw new Error(`npm ${args[0]} failed (${error.code === 'ETIMEDOUT' ? 'timed out' : `exit ${error.status ?? error.code}`})`);
  }
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

async function main(args = process.argv.slice(2), options = {}) {
  assert(!/^[/\\]{2}/.test(options.root || ROOT), 'Network folders are not supported');
  const root = fs.realpathSync(options.root || ROOT);
  assert(!/^[/\\]{2}/.test(root), 'Network folders are not supported');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const { version, requireProvenance } = parseArgs(args, pkg.version);
  assert.equal(pkg.name, 'jtcsv', 'This verifier only checks the root jtcsv package');
  assert.equal(pkg.version, version, 'Local package version must equal the requested exact release; use its matching checkout');
  const log = options.log || console.log;
  const npm = options.runNpm || runNpm;
  const get = options.download || download;
  log(`[release] Verifying jtcsv@${version} against the local packed files`);
  const cli = fs.readFileSync(path.join(root, 'bin/jtcsv.ts'), 'utf8');
  assert.equal(cli.match(/const VERSION\s*=\s*['"]([^'"]+)['"]/)?.[1], version, 'bin/jtcsv.ts VERSION mismatch');
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert(new RegExp(`^##\\s+${escaped}(?=\\s|$)`, 'm').test(changelog), `CHANGELOG.md missing exact heading ## ${version}`);
  assert(!/^[/\\]{2}/.test(os.tmpdir()), 'Scratch directory must be local and outside the repository');
  const parent = fs.realpathSync(os.tmpdir());
  assert(!/^[/\\]{2}/.test(parent) && !isWithin(root, parent), 'Scratch directory must be local and outside the repository');
  const scratch = fs.mkdtempSync(path.join(parent, 'jtcsv-verify-'));
  try {
    const registry = publicUrl(npm(['config', 'get', 'registry'], root, scratch).trim());
    assert.equal(registry.pathname, '/', 'Configured registry must be the public npm registry root');
    const metadata = verifyMetadata(JSON.parse(npm(['view', `jtcsv@${version}`, '--json', `--registry=${REGISTRY}`,
      '--strict-ssl=true', '--ignore-scripts', '--workspaces=false', '--fetch-retries=0', '--fetch-timeout=30000'], root, scratch)), version);
    log(`[release] Registry resolves exact version, expected owner ${OWNER}, and expected repository`);
    log(`[release] Build provenance: ${provenanceMetadata(metadata.dist, requireProvenance)}`);
    const keys = JSON.parse(utf8.decode(await get(`${REGISTRY}-/npm/v1/keys`, { maxBytes: JSON_LIMIT })));
    const signatures = verifyRegistrySignatures(metadata, keys);
    log(`[release] npm registry signatures: ${signatures} cryptographically verified (not build provenance)`);
    const remote = await get(metadata.dist.tarball);
    verifyIntegrity(remote, metadata.dist);
    log('[release] Downloaded tarball matches dist.integrity SHA-512 and optional SHA-1 shasum');
    const packed = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--workspaces=false', '--global=false',
      '--dry-run=false', '--pack-destination', scratch], root, scratch));
    assert(Array.isArray(packed) && packed.length === 1 && packed[0].filename === `jtcsv-${version}.tgz`, 'npm pack returned an unexpected tarball path');
    const file = path.join(scratch, packed[0].filename);
    const stat = fs.lstatSync(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && isWithin(fs.realpathSync(scratch), fs.realpathSync(file)), 'Packed tarball escapes scratch directory');
    assert(stat.size > 0 && stat.size <= MAX_COMPRESSED, 'Local tarball exceeds compressed byte limit or is empty');
    const local = fs.readFileSync(file);
    verifyIntegrity(local, packed[0]);
    const localManifest = tarManifest(local);
    const remoteManifest = tarManifest(remote);
    for (const manifest of [localManifest, remoteManifest]) {
      assert.equal(manifest.packageJson.name, 'jtcsv', 'Tarball package.json has the wrong name');
      assert.equal(manifest.packageJson.version, version, 'Tarball package.json has the wrong version');
    }
    compareManifests(localManifest.files, remoteManifest.files);
    log(`[release] Identical packed contents: ${localManifest.files.size} file paths, SHA-256 byte hashes and executable bits`);
    log('[release] CLI version and exact changelog heading match; no install, publish, lifecycle scripts or repository writes');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`[release] FAILED: ${error.message}`);
    console.error('[release] See RELEASING.md for investigation; this verifier never publishes or repairs artifacts.');
    process.exitCode = 1;
  });
}

module.exports = { exactVersion, parseArgs, publicUrl, verifyMetadata, verifyIntegrity, provenanceMetadata,
  verifyRegistrySignatures, download, tarManifest, compareManifests, npmCommand, main };
