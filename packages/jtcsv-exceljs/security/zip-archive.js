'use strict';

const fs = require('node:fs');
const {EventEmitter} = require('node:events');
const {PassThrough, Readable} = require('node:stream');
const {ZipFile} = require('yazl');
const StreamBuf = require('../lib/utils/stream-buf');

const archiveOptions = new Set([
  'zlib', 'level', 'store', 'forceZip64', 'forceLocalTime', 'forceDosTimestamp',
  'comment', 'statConcurrency', 'highWaterMark', 'readableHighWaterMark',
  'writableHighWaterMark', 'namePrependSlash',
]);
const entryOptions = new Set([
  'name', 'date', 'mode', 'store', 'base64', 'prefix', 'comment', 'stats', 'type',
  'forceDosTimestamp', 'namePrependSlash',
]);

function invalid(message) {
  return Object.assign(new Error(`ZIP archive: ${message}`), {code: 'ZIP_INVALID_OPTION'});
}

function checkOptions(options, supported, label) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw invalid(`${label} must be an object`);
  }
  for (const key of Object.keys(options)) {
    if (!supported.has(key)) throw invalid(`unsupported ${label} option "${key}"`);
  }
}

function checkBoolean(options, key) {
  if (options[key] !== undefined && typeof options[key] !== 'boolean') {
    throw invalid(`${key} must be a boolean`);
  }
}

function commentBuffer(comment, label) {
  if (comment === undefined) return Buffer.alloc(0);
  if (typeof comment !== 'string' && !Buffer.isBuffer(comment)) {
    throw invalid(`${label} must be a string or Buffer`);
  }
  const result = Buffer.from(comment);
  if (result.length > 0xffff) throw invalid(`${label} exceeds 65535 bytes`);
  return result;
}

// Archiver uses UTC DOS fields by default; yazl calls the local Date getters.
// Keep getTime() unchanged so the optional universal timestamp stays accurate.
class UtcZipDate extends Date {
  getFullYear() { return this.getUTCFullYear(); }
  getMonth() { return this.getUTCMonth(); }
  getDate() { return this.getUTCDate(); }
  getHours() { return this.getUTCHours(); }
  getMinutes() { return this.getUTCMinutes(); }
  getSeconds() { return this.getUTCSeconds(); }
}

function entryName(name, prefix) {
  if (typeof name !== 'string' || !name) throw invalid('entry name is required');
  if (prefix !== undefined && prefix !== null && typeof prefix !== 'string') {
    throw invalid('entry prefix must be a string');
  }
  name = name.replace(/\\/g, '/');
  prefix = (prefix || '').replace(/\\/g, '/');
  for (const part of [prefix, name]) {
    if (part.includes('\0') || /^[a-z]:/i.test(part.replace(/^\/+/, '')) ||
        part.split('/').includes('..')) {
      throw invalid(`unsafe entry path "${name}"`);
    }
  }
  const directory = name.endsWith('/');
  name = `${prefix}/${name}`.split('/').filter(part => part && part !== '.').join('/');
  if (directory && name) name += '/';
  if (!name || Buffer.byteLength(name) > 0xffff) throw invalid('invalid entry name length');
  return name;
}

class ZipArchive extends EventEmitter {
  constructor(options = {}) {
    super();
    checkOptions(options, archiveOptions, 'archive');
    for (const key of ['store', 'forceZip64', 'forceLocalTime', 'forceDosTimestamp', 'namePrependSlash']) {
      checkBoolean(options, key);
    }
    if (options.namePrependSlash) throw invalid('namePrependSlash is not supported (unsafe absolute paths)');
    const zlib = options.zlib === undefined ? {} : options.zlib;
    checkOptions(zlib, new Set(['level']), 'zlib');
    let level = zlib.level === undefined ? 6 : zlib.level;
    if (options.level !== undefined) level = options.level;
    if (!Number.isInteger(level) || level < -1 || level > 9) throw invalid('zlib.level must be -1 or 0..9');
    this._level = level === -1 ? 6 : level;
    this._options = {...options};
    this._comment = commentBuffer(options.comment, 'archive comment');
    if (this._comment.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))) {
      throw invalid('archive comment contains an end-of-directory signature');
    }
    this._statConcurrency = options.statConcurrency === undefined ? 4 : options.statConcurrency;
    if (!Number.isSafeInteger(this._statConcurrency) || this._statConcurrency < 1) {
      throw invalid('statConcurrency must be a positive integer');
    }
    for (const key of ['highWaterMark', 'readableHighWaterMark', 'writableHighWaterMark']) {
      if (options[key] !== undefined) {
        if (!Number.isSafeInteger(options[key]) || options[key] < 0) {
          throw invalid(`${key} must be a nonnegative integer`);
        }
      }
    }
    const streamOptions = {
      readableHighWaterMark: options.highWaterMark ?? options.readableHighWaterMark ?? 1024 * 1024,
      writableHighWaterMark: options.highWaterMark ?? options.writableHighWaterMark ?? 1024 * 1024,
    };
    // A readable facade is intentional: yazl's writable finish is NOT archive completion.
    this.outputStream = new PassThrough(streamOptions);
    this._zip = new ZipFile();
    this._queue = [];
    this._stats = [];
    this._statsActive = 0;
    this._inputs = new Map();
    this._bridges = new Set();
    this._transforms = new Set();
    this._destinations = new Map();
    this._finalizing = false;
    this._ended = false;
    this._finished = false;
    this._aborted = false;
    this.error = null;
    this._completion = new Promise((resolve, reject) => {
      this._resolve = resolve;
      this._reject = reject;
    });
    // WorkbookWriter observes errors separately and historically ignores finalize's promise.
    this._completion.catch(() => {});
    this.on('error', () => {});
    this._zip.on('error', error => this._fail(error));
    this._zip.outputStream.on('error', error => this._fail(error));
    this.outputStream.on('error', error => this._fail(error));
    this.outputStream.on('end', () => {
      this._ended = true;
      this._maybeFinish();
    });
    this.outputStream.on('close', () => {
      if (!this._ended && !this.error) this._fail(this._closedError());
    });
    this._zip.outputStream.pipe(this.outputStream);
  }

  _closedError() {
    return Object.assign(new Error('ZIP archive output closed before finishing'), {code: 'ERR_STREAM_PREMATURE_CLOSE'});
  }

  _entry(options, filename) {
    options = options || {};
    checkOptions(options, entryOptions, 'entry');
    for (const key of ['store', 'base64', 'forceDosTimestamp', 'namePrependSlash']) checkBoolean(options, key);
    if (options.namePrependSlash) throw invalid('namePrependSlash is not supported');
    if (options.type !== undefined && options.type !== 'file' && options.type !== 'directory') {
      throw invalid(`unsupported entry type "${options.type}"`);
    }
    let name = entryName(options.name === undefined ? filename : options.name, options.prefix);
    if (options.type === 'directory' && !name.endsWith('/')) name += '/';
    if (options.mode !== undefined && options.mode !== null &&
        (!Number.isInteger(options.mode) || options.mode < 0 || options.mode > 0xffff)) {
      throw invalid('entry mode must be an integer in 0..65535');
    }
    if (options.stats !== undefined && options.stats !== false && !(options.stats instanceof fs.Stats)) {
      throw invalid('entry stats must be fs.Stats');
    }
    commentBuffer(options.comment, 'entry comment');
    if (options.date !== undefined && options.date !== null && !Number.isFinite(new Date(options.date).getTime())) {
      throw invalid('entry date must be a valid Date or date string');
    }
    return {name, options: {...options}, ready: !filename, filename, source: null};
  }

  _metadata(entry) {
    const options = entry.options;
    const directory = entry.name.endsWith('/');
    const date = new Date(options.date == null ? (entry.stats ? entry.stats.mtime : Date.now()) : options.date);
    const forceDosTimestamp = options.forceDosTimestamp === undefined
      ? this._options.forceDosTimestamp !== false : options.forceDosTimestamp;
    if (!forceDosTimestamp && date.getTime() < 0) {
      throw invalid('pre-1970 dates require forceDosTimestamp:true with yazl 3.3.1');
    }
    const permissions = options.mode == null ? (entry.stats ? entry.stats.mode : (directory ? 0o755 : 0o644)) : options.mode;
    const result = {
      mtime: this._options.forceLocalTime ? date : new UtcZipDate(date),
      mode: (permissions & 0o7777) | (directory ? 0o40000 : 0o100000),
      forceDosTimestamp,
      fileComment: commentBuffer(options.comment, 'entry comment'),
    };
    if (!directory) {
      result.compressionLevel = (options.store === undefined ? this._options.store : options.store) ? 0 : this._level;
      if (entry.stats) result.size = entry.stats.size;
    }
    return result;
  }

  append(source, options) {
    if (this._finalizing || this.error) return this._queueClosed();
    try {
      const entry = this._entry(options);
      if (typeof source === 'string') source = Buffer.from(source, entry.options.base64 ? 'base64' : 'utf8');
      else if (entry.options.base64) throw invalid('base64 requires a string input');
      if (!Buffer.isBuffer(source) && (!source || typeof source.pipe !== 'function' || typeof source.on !== 'function')) {
        throw invalid('entry source must be a Buffer, string, or readable stream');
      }
      entry.source = source;
      if (!Buffer.isBuffer(source)) this._watchInput(source);
      if (this.error) return this;
      this._queue.push(entry);
      this._schedule();
    } catch (error) {
      this._fail(error);
    }
    return this;
  }

  file(filename, options) {
    if (this._finalizing || this.error) return this._queueClosed();
    try {
      if (typeof filename !== 'string' || !filename || filename.includes('\0')) throw invalid('filename must be a nonempty string');
      const entry = this._entry(options, filename);
      if (entry.options.base64) throw invalid('base64 is only supported for appended strings');
      this._queue.push(entry);
      this._stats.push(entry);
      this._statNext();
      this._schedule();
    } catch (error) {
      this._fail(error);
    }
    return this;
  }

  _queueClosed() {
    if (!this.error) this._fail(Object.assign(new Error('ZIP archive queue is closed'), {code: 'QUEUECLOSED'}));
    return this;
  }

  _statNext() {
    while (!this.error && this._stats.length && this._statsActive < this._statConcurrency) {
      const entry = this._stats.shift();
      this._statsActive++;
      const done = (error, stats) => {
        this._statsActive--;
        if (this.error) return;
        if (error) return this._fail(error);
        if (!stats.isFile()) return this._fail(invalid(`not a regular file: ${entry.filename}`));
        entry.stats = stats;
        entry.ready = true;
        this._statNext();
        this._schedule();
      };
      if (entry.options.stats) queueMicrotask(() => done(null, entry.options.stats));
      else fs.stat(entry.filename, done);
    }
  }

  _watchInput(source) {
    if (this._inputs.has(source)) throw invalid('a readable input cannot be appended more than once');
    const state = {ended: false, finished: false, bridge: null};
    this._inputs.set(source, state);
    source.on('error', error => this._fail(error));
    source.once('end', () => {
      state.ended = true;
      this._inputs.delete(source);
    });
    source.once('finish', () => { state.finished = true; });
    source.once('close', () => {
      if (!state.ended && !this.error) this._fail(this._closedError());
    });
    if (source.errored) this._fail(source.errored);
    else if (source.destroyed || source.readableEnded) this._fail(invalid('input stream was already consumed or destroyed'));
  }

  _wirePipeline(bridge, callback) {
    const restorations = [];
    const observed = new Set();
    const observe = stream => {
      if (observed.has(stream)) return;
      observed.add(stream);
      const descriptor = Object.getOwnPropertyDescriptor(stream, 'pipe');
      const pipe = stream.pipe;
      const archive = this;
      Object.defineProperty(stream, 'pipe', {
        configurable: true,
        writable: true,
        value(destination, ...args) {
          if (destination !== archive._zip.outputStream) {
            archive._transforms.add(destination);
            destination.on('error', error => archive._fail(error));
            destination.once('close', () => archive._transforms.delete(destination));
            observe(destination);
          }
          return pipe.call(this, destination, ...args);
        },
      });
      restorations.push(() => {
        if (descriptor) Object.defineProperty(stream, 'pipe', descriptor);
        else delete stream.pipe;
      });
    };
    // Pinned yazl 3.3.1 synchronously wires CRC/counters/DeflateRaw with pipe().
    // Capture only these owned instances, without global patches or private pipes state.
    try {
      observe(bridge);
      callback(null, bridge);
    } finally {
      for (let i = restorations.length - 1; i >= 0; i--) restorations[i]();
    }
  }

  _schedule() {
    if (this._scheduled || this.error) return;
    this._scheduled = true;
    setImmediate(() => {
      this._scheduled = false;
      try {
        while (!this.error && this._queue.length && this._queue[0].ready) {
          const entry = this._queue.shift();
          const metadata = this._metadata(entry);
          if (entry.name.endsWith('/')) {
            if (!Buffer.isBuffer(entry.source) || entry.source.length) throw invalid('directory entries require an empty Buffer or string');
            this._zip.addEmptyDirectory(entry.name, metadata);
          } else {
            // addBuffer compresses eagerly. Lazy streams bound compression and file descriptors.
            this._zip.addReadStreamLazy(entry.name, metadata, callback => {
              if (this.error) return;
              try {
                let source = entry.source;
                if (entry.filename) {
                  source = fs.createReadStream(entry.filename, {highWaterMark: 64 * 1024});
                  this._watchInput(source);
                } else if (Buffer.isBuffer(source)) {
                  source = Readable.from([source], {objectMode: false});
                  this._watchInput(source);
                }
                const bridge = new PassThrough({highWaterMark: 64 * 1024});
                this._bridges.add(bridge);
                const state = this._inputs.get(source);
                if (!state || this.error) return;
                state.bridge = bridge;
                bridge.on('error', error => this._fail(error));
                bridge.once('end', () => {
                  state.ended = true;
                  this._inputs.delete(source);
                  source.unpipe(bridge);
                  state.bridge = null;
                  this._bridges.delete(bridge);
                });
                this._wirePipeline(bridge, callback);
                if (this.error) return;
                source.pipe(bridge);
                // Worksheet StreamBuf may finish while queued and paused. Its pipe()
                // neither flushes nor replays that finish, unlike a native Readable.
                if (source instanceof StreamBuf && state.finished && !bridge.writableEnded) {
                  source._flush();
                  bridge.end();
                }
                entry.source = null;
              } catch (error) {
                this._fail(error);
              }
            });
          }
        }
        if (this._finalizing && !this.error && !this._queue.length && !this._zip.ended) {
          this._zip.end({forceZip64Format: this._options.forceZip64, comment: this._comment});
        }
      } catch (error) {
        this._fail(error);
      }
    });
  }

  pipe(destination, options) {
    if (!destination || typeof destination.write !== 'function' || typeof destination.on !== 'function') {
      throw invalid('pipe destination must be a writable stream');
    }
    if (options && Object.keys(options).some(key => key !== 'end')) throw invalid('unsupported pipe option');
    if (options && options.end === false) throw invalid('pipe end:false cannot provide archive completion');
    if (this._destinations.has(destination)) return destination;
    const state = {finished: false};
    this._destinations.set(destination, state);
    destination.on('error', error => this._fail(error));
    destination.once('finish', () => {
      state.finished = true;
      this._maybeFinish();
    });
    destination.once('close', () => {
      if (!state.finished && !this.error) this._fail(this._closedError());
    });
    if (this.error) {
      if (typeof destination.destroy === 'function') destination.destroy(this.error);
    } else if (destination.destroyed || destination.writableFinished) {
      this._fail(this._closedError());
    } else {
      try { this.outputStream.pipe(destination); } catch (error) { this._fail(error); }
    }
    return destination;
  }

  finalize() {
    if (!this._finalizing) {
      this._finalizing = true;
      this._schedule();
    }
    return this._completion;
  }

  _maybeFinish() {
    if (this.error || this._finished || !this._ended) return;
    for (const state of this._destinations.values()) if (!state.finished) return;
    this._finished = true;
    this._resolve();
    this.emit('finish');
  }

  _fail(error) {
    if (this.error || this._finished) return;
    this.error = error instanceof Error ? error : new Error(String(error));
    this._reject(this.error);
    // Stop yazl before destroying sources; no further central directory may be written.
    this._zip.errored = true;
    this._queue.length = 0;
    this._stats.length = 0;
    for (const [source, state] of this._inputs) {
      try {
        if (typeof source.unpipe === 'function') source.unpipe(state.bridge || undefined);
        if (source instanceof StreamBuf) {
          // Legacy StreamBuf has no native stream state, so destroy() throws.
          source.pause();
          source.buffers.length = 0;
          source.pipes.length = 0;
          source.inPos = 0;
          source.outPos = 0;
        } else if (typeof source.destroy === 'function') source.destroy();
        else if (typeof source.pause === 'function') source.pause();
      } catch (_) { /* Cleanup must not replace the first archive failure. */ }
      state.bridge = null;
    }
    this._inputs.clear();
    for (const bridge of this._bridges) bridge.destroy();
    this._bridges.clear();
    for (const transform of this._transforms) {
      transform.unpipe();
      transform.destroy();
    }
    this._transforms.clear();
    this._zip.outputStream.destroy();
    this.outputStream.destroy();
    for (const destination of this._destinations.keys()) {
      if (typeof destination.destroy === 'function') {
        try { destination.destroy(this.error); } catch (_) { /* Error is also observable on the archive. */ }
      }
    }
    this.emit('error', this.error);
  }

  abort() {
    if (!this._aborted && !this._finished && !this.error) {
      this._aborted = true;
      this._fail(Object.assign(new Error('ZIP archive aborted'), {code: 'ABORTED'}));
    }
    return this;
  }
}

function createArchive(format, options) {
  if (format !== 'zip') throw invalid(`unsupported archive format "${format}"`);
  return new ZipArchive(options);
}

module.exports = createArchive;
module.exports.createArchive = createArchive;
