/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createHash, generateKeyPairSync, sign } from 'crypto';
import { gzipSync } from 'zlib';
import { EventEmitter } from 'events';
import { Readable } from 'stream';

const { exactVersion, parseArgs, publicUrl, verifyMetadata, verifyIntegrity, provenanceMetadata,
  verifyRegistrySignatures, download, tarManifest, compareManifests, main } = require('../scripts/verify-release');
const https = require('node:https');

type Entry = { name: string; bytes?: Buffer; type?: string; mode?: number; size?: number; prefix?: string; linkname?: string };
const VERSION = '5.0.0';
const REGISTRY = 'https://registry.npmjs.org/';
const packageBytes = Buffer.from(JSON.stringify({ name: 'jtcsv', version: VERSION }));
const packageEntry: Entry = { name: 'package/package.json', bytes: packageBytes };
const binaryEntry: Entry = { name: 'package/dist/index.js', bytes: Buffer.from([0, 255, 13, 10, 128]) };

function tarEntry(entry: Entry, mtime = 1): Buffer {
  const header = Buffer.alloc(512);
  const bytes = entry.bytes || Buffer.alloc(0);
  const octal = (value: number, start: number, length: number) => {
    header.write(`${value.toString(8).padStart(length - 1, '0')}\0`, start, length, 'ascii');
  };
  header.write(entry.name, 0, 100);
  octal(entry.mode ?? 0o644, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(entry.size ?? bytes.length, 124, 12);
  octal(mtime, 136, 12);
  header.fill(32, 148, 156);
  header.write(entry.type || '0', 156, 1);
  if (entry.linkname) {
    header.write(entry.linkname, 157, 100);
  }
  header.write('ustar\0', 257, 6);
  header.write('00', 263, 2);
  if (entry.prefix) {
    header.write(entry.prefix, 345, 155);
  }
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return Buffer.concat([header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)]);
}

function archive(entries: Entry[] = [packageEntry, binaryEntry], mtime = 1): Buffer {
  return gzipSync(Buffer.concat([...entries.map(entry => tarEntry(entry, mtime)), Buffer.alloc(1024)]));
}

function pax(values: Record<string, string>): Buffer {
  return Buffer.concat(Object.entries(values).map(([key, value]) => {
    const content = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(content) + 1;
    while (length !== Buffer.byteLength(content) + String(length).length) {
      length = Buffer.byteLength(content) + String(length).length;
    }
    return Buffer.from(`${length}${content}`);
  }));
}

function dist(bytes: Buffer) {
  return { tarball: `${REGISTRY}jtcsv/-/jtcsv-${VERSION}.tgz`,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
    shasum: createHash('sha1').update(bytes).digest('hex') };
}

function metadata(bytes = archive()): any {
  return { name: 'jtcsv', version: VERSION, maintainers: [{ name: 'fomenkoruslan' }],
    repository: { url: 'git+https://github.com/Linol-Hamelton/jtcsv.git' }, dist: dist(bytes) };
}

const signingPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
function signedMetadata(bytes = archive()) {
  const value = metadata(bytes);
  const sig = sign('sha256', Buffer.from(`jtcsv@${VERSION}:${value.dist.integrity}`), signingPair.privateKey).toString('base64');
  value.dist.signatures = [{ sig, keyid: 'test-key' }];
  const keys = { keys: [{ keyid: 'test-key', expires: null, keytype: 'ecdsa-sha2-nistp256', scheme: 'ecdsa-sha2-nistp256',
    key: signingPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }] };
  return { value, keys };
}

describe('post-publish release identity', () => {
  test.each(['5.0.0', '5.1.0-beta.0', '5.1.0-beta.2+build.7'])('accepts exact version %s', version => {
    expect(exactVersion(version)).toBe(version);
  });

  test.each(['latest', 'next', '^5.0.0', '5.0', 'v5.0.0', '05.0.0', '5.0.0-beta.01', '5.0.0 --registry=x',
    'file:package.tgz', '--ignore-scripts=false', '5.0.0;echo bad', '5.0.0\n', '5.0.0\r', '5.0.0\r\n', '5.0.0\u2028', '5.0.0\u2029',
    '9007199254740992.0.0'])('rejects non-exact or unsafe version %j', version => {
    expect(() => exactVersion(version)).toThrow(/exact semantic version/);
  });

  test('keeps the positional version/default and adds only an explicit provenance policy flag', () => {
    expect(parseArgs([], VERSION)).toEqual({ version: VERSION, requireProvenance: false });
    expect(parseArgs(['--require-provenance', '5.1.0-beta.0'], VERSION)).toEqual({ version: '5.1.0-beta.0', requireProvenance: true });
    expect(() => parseArgs(['5.0.0', '5.1.0'], VERSION)).toThrow(/Usage/);
    expect(() => parseArgs(['--remote-only'], VERSION)).toThrow();
    expect(() => parseArgs(['--require-provenance', '--require-provenance'], VERSION)).toThrow(/Usage/);
  });

  test.each(['http://registry.npmjs.org/jtcsv', 'file:///tmp/archive.tgz', '\\\\server\\archive.tgz',
    'https://localhost/archive.tgz', 'https://127.0.0.1/archive.tgz', 'https://registry.npmjs.org.evil.test/a',
    'https://registry.npmjs.org@evil.test/a', 'https://user:token@registry.npmjs.org/a', 'https://registry.npmjs.org:444/a',
    'https://registry.npmjs.org/a/../b', 'https://registry.npmjs.org/%2e%2e/a', 'https://registry.npmjs.org//a',
    'https://registry.npmjs.org/a?token=x', 'https://registry.npmjs.org/a#x', 'https://registry.npmjs.org\\evil.test/a'])('rejects unsafe registry URL %j', url => {
    expect(() => publicUrl(url)).toThrow();
  });

  test('checks exact identity, expected owner/repository, and canonical tarball path before downloading', () => {
    expect(verifyMetadata(metadata(), VERSION).version).toBe(VERSION);
    expect(verifyMetadata({ ...metadata(), maintainers: ['fomenkoruslan <owner@example.test>'] }, VERSION).version).toBe(VERSION);
    for (const change of [
      { name: 'other' }, { version: '5.0.1' }, { maintainers: [{ name: 'stranger' }] }, { maintainers: ['stranger <fomenkoruslan@example.test>'] },
      { repository: { url: 'https://github.com/other/jtcsv.git' } },
      { dist: { ...dist(archive()), tarball: `${REGISTRY}other/-/other-5.0.0.tgz` } },
      { dist: { ...dist(archive()), integrity: 'sha1-AAAAAAAAAAAAAAAAAAAAAAAAAAA=' } }
    ]) {
      expect(() => verifyMetadata({ ...metadata(), ...change }, VERSION)).toThrow();
    }
  });

  test('checks actual compressed bytes against SHA-512 and the optional SHA-1, not file counts', () => {
    const bytes = archive();
    expect(() => verifyIntegrity(bytes, dist(bytes))).not.toThrow();
    expect(() => verifyIntegrity(bytes, { integrity: dist(bytes).integrity })).not.toThrow();
    expect(() => verifyIntegrity(archive([packageEntry, { ...binaryEntry, bytes: Buffer.from([0, 254, 13, 10, 128]) }]), dist(bytes))).toThrow(/SHA-512/);
    expect(() => verifyIntegrity(bytes, { ...dist(bytes), shasum: '0'.repeat(40) })).toThrow(/SHA-1/);
    expect(() => verifyIntegrity(bytes, { ...dist(bytes), shasum: 'not-a-digest' })).toThrow(/Malformed/);
    for (const integrity of ['', 'sha512-AAAA', `${dist(bytes).integrity}!`, dist(bytes).integrity.replace(/=$/, ''), 'sha256-' + 'A'.repeat(44)]) {
      expect(() => verifyIntegrity(bytes, { integrity })).toThrow();
    }
  });

  test('verifies npm registry signatures cryptographically and rejects tampering, absent keys and expiry', () => {
    const { value, keys } = signedMetadata();
    expect(verifyRegistrySignatures(value, keys)).toBe(1);
    expect(() => verifyRegistrySignatures({ ...value, version: '5.0.1' }, keys)).toThrow(/verification failed/);
    expect(() => verifyRegistrySignatures(metadata(), keys)).toThrow(/registry signatures/);
    expect(() => verifyRegistrySignatures(value, { keys: [] })).toThrow(/trusted npm registry key/);
    expect(() => verifyRegistrySignatures(value, { keys: [{ ...keys.keys[0], expires: '2000-01-01T00:00:00Z' }] })).toThrow(/expired/);
    expect(() => verifyRegistrySignatures(value, { keys: [{ ...keys.keys[0], scheme: 'unknown' }] })).toThrow(/Unsupported/);
  });

  test('does not equate signatures or SLSA metadata presence with verified build provenance', () => {
    const value = signedMetadata().value;
    expect(provenanceMetadata(value.dist)).toMatch(/not present/);
    expect(() => provenanceMetadata(value.dist, true)).toThrow(/provenance metadata is missing/);
    const attestations = { url: `${REGISTRY}-/npm/v1/attestations/jtcsv@5.0.0`, provenance: { predicateType: 'https://slsa.dev/provenance/v1' } };
    expect(provenanceMetadata({ attestations }, true)).toMatch(/NOT cryptographically verified/);
    expect(() => provenanceMetadata({ attestations: { ...attestations, provenance: { predicateType: 'unknown' } } }, true)).toThrow(/predicateType/);
    expect(() => provenanceMetadata({ attestations: { ...attestations, url: 'https://localhost/attestation' } }, true)).toThrow();
  });
});

describe('bounded tar content manifests without extraction', () => {
  test('hashes binary file bytes and executable bits, ignoring tar ownership/timestamps and gzip differences', () => {
    const first = archive();
    const second = archive([binaryEntry, packageEntry], 999);
    expect(first.equals(second)).toBe(false);
    const local = tarManifest(first);
    const remote = tarManifest(second);
    expect(local.packageJson).toEqual({ name: 'jtcsv', version: VERSION });
    expect(local.files.get('dist/index.js')).toEqual({ size: 5,
      sha256: createHash('sha256').update(binaryEntry.bytes!).digest('hex'), executable: 0 });
    expect(() => compareManifests(local.files, remote.files)).not.toThrow();
    const changed = tarManifest(archive([packageEntry, { ...binaryEntry, bytes: Buffer.from([0, 254, 13, 10, 128]) }]));
    expect(() => compareManifests(local.files, changed.files)).toThrow(/content changed: dist\/index.js/);
    const executable = tarManifest(archive([packageEntry, { ...binaryEntry, mode: 0o755 }]));
    expect(() => compareManifests(local.files, executable.files)).toThrow(/executable bits changed/);
    expect(() => compareManifests(local.files, tarManifest(archive([packageEntry])).files)).toThrow(/missing remote file/);
    expect(() => compareManifests(local.files, tarManifest(archive([packageEntry, binaryEntry, { name: 'package/extra', bytes: Buffer.from('x') }])).files)).toThrow(/extra remote file/);
  });

  test('supports USTAR prefixes, PAX UTF-8 paths/sizes and GNU long paths', () => {
    const longPath = `package/dist/${'a'.repeat(140)}.js`;
    const entries: Entry[] = [packageEntry,
      { name: 'file.js', prefix: 'package/dist', bytes: Buffer.from('prefix') },
      { name: 'PaxHeader', type: 'x', bytes: pax({ path: 'package/dist/caf\u00e9.js', size: '3', mtime: '123.4' }) },
      { name: 'placeholder', size: 0, bytes: Buffer.from('pax') },
      { name: '././@LongLink', type: 'L', bytes: Buffer.from(`${longPath}\0`) },
      { name: 'placeholder', bytes: Buffer.from('gnu') }];
    const parsed = tarManifest(archive(entries));
    expect([...parsed.files.keys()]).toEqual(['package.json', 'dist/file.js', 'dist/caf\u00e9.js', longPath.slice(8)]);
    expect(parsed.files.get('dist/caf\u00e9.js').size).toBe(3);
  });

  test('does not interpret legacy GNU timestamp fields as a USTAR path prefix', () => {
    const gnu = tarEntry(binaryEntry);
    gnu.write('ustar ', 257, 6);
    gnu.write(' \0', 263, 2);
    gnu.write('00000000001\0', 345, 12);
    gnu.fill(32, 148, 156);
    gnu.write(`${gnu.subarray(0, 512).reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    const result = tarManifest(gzipSync(Buffer.concat([tarEntry(packageEntry), gnu, Buffer.alloc(1024)])));
    expect(result.files.has('dist/index.js')).toBe(true);
  });

  test('refuses the PAX/GNU precedence false-pass instead of reporting the expected file', () => {
    const expected = tarManifest(archive());
    const malicious = archive([packageEntry,
      { name: 'PaxHeader', type: 'x', bytes: pax({ path: binaryEntry.name }) },
      { name: '././@LongLink', type: 'L', bytes: Buffer.from('package/dist/unexpected.js\0') },
      { ...binaryEntry, name: 'package/dist/unexpected.js' }]);
    expect(() => compareManifests(expected.files, tarManifest(malicious).files)).toThrow(/Ambiguous tar extension/);
  });

  test('refuses the global PAX path false-pass instead of reporting the expected file', () => {
    const expected = tarManifest(archive());
    const malicious = archive([packageEntry,
      { name: 'GlobalPaxHeader', type: 'g', bytes: pax({ path: binaryEntry.name }) },
      { ...binaryEntry, name: 'package/dist/unexpected.js' }]);
    expect(() => compareManifests(expected.files, tarManifest(malicious).files)).toThrow(/Global PAX path\/size/);
  });

  test.each(['path', 'size'])('rejects global PAX %s even when empty or identical to the next entry', key => {
    for (const value of ['', key === 'path' ? binaryEntry.name : String(binaryEntry.bytes!.length)]) {
      expect(() => tarManifest(archive([packageEntry,
        { name: 'GlobalPaxHeader', type: 'g', bytes: pax({ [key]: value }) }, binaryEntry]))).toThrow(/Global PAX path\/size/);
    }
  });

  test('accepts benign global PAX timestamps/ownership without changing the content manifest', () => {
    const expected = tarManifest(archive());
    const benign = archive([{ name: 'GlobalPaxHeader', type: 'g', bytes: pax({ mtime: '123.4', uid: '1000', uname: 'builder' }) },
      packageEntry, binaryEntry]);
    expect(() => compareManifests(expected.files, tarManifest(benign).files)).not.toThrow();
  });

  test('rejects stacked local extensions in either order, repeated paths and even empty PAX headers', () => {
    const paxPath: Entry = { name: 'PaxHeader', type: 'x', bytes: pax({ path: binaryEntry.name }) };
    const gnuPath: Entry = { name: '././@LongLink', type: 'L', bytes: Buffer.from(`${binaryEntry.name}\0`) };
    const emptyPax: Entry = { name: 'PaxHeader', type: 'x' };
    for (const extensions of [[paxPath, gnuPath], [gnuPath, paxPath], [paxPath, paxPath], [gnuPath, gnuPath],
      [emptyPax, paxPath], [paxPath, { ...paxPath, bytes: pax({ path: 'package/dist/unexpected.js' }) }],
      [paxPath, { ...paxPath, bytes: pax({ mtime: '123.4' }) }]]) {
      expect(() => tarManifest(archive([packageEntry, ...extensions, binaryEntry]))).toThrow(/Ambiguous tar extension/);
    }
    expect(() => tarManifest(archive([packageEntry,
      { ...paxPath, bytes: Buffer.concat([pax({ path: binaryEntry.name }), pax({ path: binaryEntry.name })]) },
      binaryEntry]))).toThrow(/duplicate PAX key/);
    expect(() => tarManifest(archive([packageEntry, emptyPax]))).toThrow(/Dangling tar extension/);
  });

  test.each(['../escape', '/package/absolute', 'package/../escape', 'package/a/../../escape', 'package//empty',
    'package/./dot', 'package/dir\\escape', 'package/C:drive', 'package/a\nline', 'package/nul.txt', 'package/file.'])('rejects unsafe tar path %j', name => {
    expect(() => tarManifest(archive([packageEntry, { ...binaryEntry, name }]))).toThrow(/Unsafe tar entry/);
  });

  test.each(['1', '2', '3', '4', '6', '7', 'S', 'K'])('rejects links and unsupported type %j', type => {
    expect(() => tarManifest(archive([packageEntry, { ...binaryEntry, type }]))).toThrow(/Unsupported tar entry type/);
  });

  test.each(['0', '\0', '5', 'x', 'g', 'L'])('rejects a checksum-valid nonempty linkname on accepted type %j before manifest comparison', type => {
    const expected = tarManifest(archive());
    const entry: Entry = { name: 'package/expected.js', type, linkname: 'package/other.js' };
    if (type === '0' || type === '\0') {
      entry.bytes = binaryEntry.bytes;
      expected.files = tarManifest(archive([packageEntry, { ...entry, linkname: undefined }])).files;
    } else if (type === '5') {
      entry.name = 'package/directory/';
    } else if (type === 'x' || type === 'g') {
      entry.bytes = pax({ mtime: '123.4' });
    } else {
      entry.bytes = Buffer.from(`${binaryEntry.name}\0`);
    }
    const malicious = archive([packageEntry, entry, ...(type === '0' || type === '\0' ? [] : [binaryEntry])]);
    expect(() => compareManifests(expected.files, tarManifest(malicious).files)).toThrow(/Tar linkname must be empty/);
  });

  test('rejects PAX traversal/sparse/link semantics and malformed record lengths', () => {
    for (const values of [{ path: 'package/../escape' }, { 'GNU.sparse.size': '10' }, { linkpath: 'package/target' }, { 'SCHILY.mode': '0755' }]) {
      expect(() => tarManifest(archive([packageEntry, { name: 'PaxHeader', type: 'x', bytes: pax(values) }, binaryEntry]))).toThrow();
    }
    expect(() => tarManifest(archive([packageEntry, { name: 'PaxHeader', type: 'x', bytes: Buffer.from('999 path=package/a\n') }, binaryEntry]))).toThrow(/PAX/);
  });

  test('rejects duplicate paths, directories as ancestors of files, and file/directory collisions', () => {
    expect(() => tarManifest(archive([packageEntry, binaryEntry, binaryEntry]))).toThrow(/Duplicate/);
    const directory: Entry = { name: 'package/dist/', type: '5' };
    expect(tarManifest(archive([packageEntry, directory, binaryEntry])).files.size).toBe(2);
    const file: Entry = { name: 'package/dist', bytes: Buffer.from('not a directory') };
    expect(() => tarManifest(archive([packageEntry, file, binaryEntry]))).toThrow(/collision/);
    expect(() => tarManifest(archive([packageEntry, binaryEntry, file]))).toThrow(/collision/);
    expect(() => tarManifest(archive([packageEntry, { ...directory, bytes: Buffer.from('invalid') }]))).toThrow(/directory contains/);
  });

  test('rejects corrupted headers, truncated/endless tar, trailing data and excessive entry counts', () => {
    const header = tarEntry(binaryEntry);
    header[0] ^= 1;
    expect(() => tarManifest(gzipSync(Buffer.concat([header, Buffer.alloc(1024)])))).toThrow(/checksum/);
    expect(() => tarManifest(gzipSync(tarEntry(packageEntry)))).toThrow(/end marker/);
    expect(() => tarManifest(gzipSync(Buffer.concat([tarEntry(packageEntry), Buffer.alloc(512)])))).toThrow(/end marker/);
    expect(() => tarManifest(gzipSync(Buffer.concat([tarEntry(packageEntry), Buffer.alloc(1024), tarEntry(binaryEntry)])))).toThrow(/trailing data/);
    expect(() => tarManifest(archive([packageEntry, { ...binaryEntry, size: 64 * 1024 * 1024 }]))).toThrow(/Truncated/);
    expect(() => tarManifest(archive([packageEntry, ...Array.from({ length: 10000 }, (_, i) => ({ name: `package/f${i}` }))]))).toThrow(/entry count/);
  });

  test('bounds inflated gzip size even when compressed bytes are small', () => {
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024 + 1));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => tarManifest(bomb)).toThrow();
  });

  test('rejects compressed archives over 32 MiB before parsing or hashing', () => {
    const oversized = Buffer.alloc(32 * 1024 * 1024 + 1);
    expect(() => tarManifest(oversized)).toThrow(/compressed byte limit/);
    expect(() => verifyIntegrity(oversized, dist(archive()))).toThrow(/compressed byte limit/);
  });
});

describe('bounded registry transport (no network)', () => {
  afterEach(() => jest.restoreAllMocks());

  function transport(responses: Array<{ status?: number; headers?: Record<string, string>; chunks?: Buffer[]; stalled?: boolean }>) {
    const requests: any[] = [];
    const mock = jest.spyOn(https, 'get').mockImplementation(((_url: any, _options: any, callback: any) => {
      const request: any = new EventEmitter();
      request.destroy = jest.fn();
      requests.push(request);
      const item = responses.shift()!;
      if (!item.stalled) {
        setImmediate(() => {
          const response: any = Readable.from(item.chunks || []);
          response.statusCode = item.status ?? 200;
          response.headers = item.headers || {};
          callback(response);
        });
      }
      return request;
    }) as any);
    return { mock, requests };
  }

  test('downloads bytes with TLS validation and checks declared and streamed byte limits', async () => {
    const { mock } = transport([{ chunks: [Buffer.from('abc')] }, { headers: { 'content-length': '4' } }, { chunks: [Buffer.from('ab'), Buffer.from('cd')] }]);
    await expect(download(`${REGISTRY}jtcsv`, { maxBytes: 3 })).resolves.toEqual(Buffer.from('abc'));
    expect(mock.mock.calls[0][1]).toMatchObject({ rejectUnauthorized: true, headers: { 'Accept-Encoding': 'identity' } });
    await expect(download(`${REGISTRY}jtcsv`, { maxBytes: 3 })).rejects.toThrow(/byte limit/);
    await expect(download(`${REGISTRY}jtcsv`, { maxBytes: 3 })).rejects.toThrow(/byte limit/);
  });

  test.each(['http://registry.npmjs.org/a', 'https://localhost/a', 'file:///tmp/a', '//evil.test/a', '/a/../b', '/%2e%2e/b'])('rejects unsafe redirect %s before making another request', async location => {
    const { mock } = transport([{ status: 302, headers: { location } }]);
    await expect(download(`${REGISTRY}jtcsv`)).rejects.toThrow();
    expect(mock).toHaveBeenCalledTimes(1);
  });

  test('permits a bounded same-registry redirect chain and rejects a loop', async () => {
    const { mock } = transport([{ status: 302, headers: { location: '/next' } }, { chunks: [Buffer.from('ok')] },
      ...Array.from({ length: 4 }, () => ({ status: 302, headers: { location: '/again' } }))]);
    await expect(download(`${REGISTRY}jtcsv`)).resolves.toEqual(Buffer.from('ok'));
    await expect(download(`${REGISTRY}jtcsv`)).rejects.toThrow(/Too many/);
    expect(mock).toHaveBeenCalledTimes(6);
  });

  test('times out a stalled request and rejects HTTP failures and length mismatches', async () => {
    const { requests } = transport([{ stalled: true }, { status: 404 }, { headers: { 'content-length': '5' }, chunks: [Buffer.from('shorter')] }]);
    await expect(download(`${REGISTRY}jtcsv`, { timeoutMs: 10 })).rejects.toThrow(/timed out/);
    expect(requests[0].destroy).toHaveBeenCalled();
    await expect(download(`${REGISTRY}jtcsv`)).rejects.toThrow(/HTTP 404/);
    await expect(download(`${REGISTRY}jtcsv`)).rejects.toThrow(/length mismatch/);
  });
});

describe('read-only CLI orchestration (isolated fixtures, no network or npm install)', () => {
  let root: string;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-release-contract-')));
    fs.mkdirSync(path.join(root, 'bin'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'jtcsv', version: VERSION }));
    fs.writeFileSync(path.join(root, 'bin/jtcsv.ts'), `const VERSION = '${VERSION}';`);
    fs.writeFileSync(path.join(root, 'CHANGELOG.md'), `## ${VERSION}\n`);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  function fixture(remote = archive(), local = archive(), registry = REGISTRY) {
    const { value, keys } = signedMetadata(remote);
    let scratch: string | undefined;
    const npm = jest.fn((args: string[], cwd: string, temp: string) => {
      expect(cwd).toBe(fs.realpathSync(root));
      expect(path.relative(root, temp).startsWith('..')).toBe(true);
      scratch = temp;
      if (args[0] === 'config') {
        return registry;
      }
      if (args[0] === 'view') {
        expect(args).toContain(`jtcsv@${VERSION}`);
        expect(args).toContain(`--registry=${REGISTRY}`);
        return JSON.stringify(value);
      }
      expect(args[0]).toBe('pack');
      expect(args).toContain('--ignore-scripts');
      expect(args).toContain('--workspaces=false');
      expect(args[args.indexOf('--pack-destination') + 1]).toBe(temp);
      fs.writeFileSync(path.join(temp, `jtcsv-${VERSION}.tgz`), local);
      return JSON.stringify([{ filename: `jtcsv-${VERSION}.tgz`, ...dist(local) }]);
    });
    const get = jest.fn(async (url: string) => {
      if (url === `${REGISTRY}-/npm/v1/keys`) {
        return Buffer.from(JSON.stringify(keys));
      }
      expect(url).toBe(value.dist.tarball);
      return remote;
    });
    const log = jest.fn();
    return { npm, get, log, value, options: { root, runNpm: npm, download: get, log }, scratch: () => scratch };
  }

  test('compares bytes with no install/audit/publish/build commands and removes all scratch output', async () => {
    const test = fixture(archive(), archive([binaryEntry, packageEntry], 123));
    const before = fs.readFileSync(path.join(root, 'package.json'));
    await expect(main([], test.options)).resolves.toBeUndefined();
    expect(test.npm.mock.calls.map(call => call[0][0])).toEqual(['config', 'view', 'pack']);
    expect(fs.readFileSync(path.join(root, 'package.json'))).toEqual(before);
    expect(fs.readdirSync(root).sort()).toEqual(['CHANGELOG.md', 'bin', 'package.json']);
    expect(fs.existsSync(test.scratch()!)).toBe(false);
    expect(test.log.mock.calls.flat().join('\n')).toMatch(/not present/);
  });

  test('runs npm without a shell, disables lifecycle scripts in flags/environment, and bounds the subprocess', async () => {
    const test = fixture();
    const childProcess = require('node:child_process');
    const npmCli = path.join(root, 'npm-cli.js');
    const original = { npm_execpath: process.env.npm_execpath, npm_config_ignore_scripts: process.env.npm_config_ignore_scripts,
      NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH };
    fs.writeFileSync(npmCli, '');
    Object.assign(process.env, { npm_execpath: npmCli, npm_config_ignore_scripts: 'false', NODE_OPTIONS: '--require=untrusted', NODE_PATH: 'untrusted' });
    const spawn = jest.spyOn(childProcess, 'execFileSync').mockImplementation(((command: string, args: string[], options: any) => {
      expect(command).toBe(process.execPath);
      expect(args[0]).toBe(npmCli);
      expect(options).toMatchObject({ shell: false, windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGKILL' });
      expect(options.env.npm_config_ignore_scripts).toBe('true');
      expect(options.env.npm_config_workspaces).toBe('false');
      expect(options.env.HUSKY).toBe('0');
      expect(options.env.NODE_OPTIONS).toBeUndefined();
      expect(options.env.NODE_PATH).toBeUndefined();
      const scratch = path.dirname(options.env.npm_config_cache);
      return test.npm(args.slice(1), options.cwd, scratch);
    }) as any);
    try {
      let isolated: any;
      jest.isolateModules(() => {
        isolated = require('../scripts/verify-release');
      });
      await isolated.main([], { root, download: test.get, log: test.log });
      expect(spawn).toHaveBeenCalledTimes(3);
      expect(fs.existsSync(test.scratch()!)).toBe(false);
    } finally {
      spawn.mockRestore();
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  test('fails honestly on changed local release contents and cleans scratch on failure', async () => {
    const test = fixture(archive(), archive([packageEntry, { ...binaryEntry, bytes: Buffer.from('tampered') }]));
    await expect(main([], test.options)).rejects.toThrow(/content changed/);
    expect(fs.existsSync(test.scratch()!)).toBe(false);
  });

  test('rejects mismatched checkout or CLI version before invoking npm', async () => {
    const test = fixture();
    await expect(main(['5.0.1'], test.options)).rejects.toThrow(/Local package version/);
    fs.writeFileSync(path.join(root, 'bin/jtcsv.ts'), "const VERSION = '4.0.0';");
    await expect(main([], test.options)).rejects.toThrow(/VERSION mismatch/);
    expect(test.npm).not.toHaveBeenCalled();
  });

  test('rejects network root folders before attempting any filesystem access', async () => {
    const test = fixture();
    await expect(main([], { ...test.options, root: '\\\\server\\jtcsv' })).rejects.toThrow(/Network folders/);
    expect(test.npm).not.toHaveBeenCalled();
  });

  test('requires an exact changelog heading, including prerelease and build metadata boundaries', async () => {
    const test = fixture();
    fs.writeFileSync(path.join(root, 'CHANGELOG.md'), '## 5.0.0-beta.0\n');
    await expect(main([], test.options)).rejects.toThrow(/exact heading/);
    expect(test.npm).not.toHaveBeenCalled();
  });

  test('rejects a private configured registry before viewing or downloading', async () => {
    const test = fixture(archive(), archive(), 'http://localhost:4873/');
    await expect(main([], test.options)).rejects.toThrow();
    expect(test.npm).toHaveBeenCalledTimes(1);
    expect(test.get).not.toHaveBeenCalled();
    expect(fs.existsSync(test.scratch()!)).toBe(false);
  });

  test('requires provenance metadata only when explicitly requested, without treating it as proof', async () => {
    const test = fixture();
    await expect(main(['--require-provenance'], test.options)).rejects.toThrow(/provenance metadata is missing/);
    expect(test.get).not.toHaveBeenCalled();
    expect(fs.existsSync(test.scratch()!)).toBe(false);
  });

  test('rejects pack filename traversal before reading an arbitrary file', async () => {
    const test = fixture();
    const previous = test.options.runNpm;
    test.options.runNpm = ((args: string[], cwd: string, scratch: string) => args[0] === 'pack'
      ? JSON.stringify([{ filename: '../escape.tgz', ...dist(archive()) }]) : previous(args, cwd, scratch)) as any;
    await expect(main([], test.options)).rejects.toThrow(/unexpected tarball path/);
    expect(fs.existsSync(test.scratch()!)).toBe(false);
  });
});
