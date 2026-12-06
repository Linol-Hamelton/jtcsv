const fs = require('fs');
const {EventEmitter} = require('events');
const {Readable} = require('readable-stream');
const nodeStream = require('stream');
const unzip = require('unzipper');
const tmp = require('tmp');
const parseSax = require('../../utils/parse-sax');

const StyleManager = require('../../xlsx/xform/style/styles-xform');
const WorkbookXform = require('../../xlsx/xform/book/workbook-xform');
const RelationshipsXform = require('../../xlsx/xform/core/relationships-xform');

const WorksheetReader = require('./worksheet-reader');
const HyperlinkReader = require('./hyperlink-reader');

tmp.setGracefulCleanup();

class WorkbookReader extends EventEmitter {
  constructor(input, options = {}) {
    super();

    this.input = input;

    this.options = {
      worksheets: 'emit',
      sharedStrings: 'cache',
      hyperlinks: 'ignore',
      styles: 'ignore',
      entries: 'ignore',
      ...options,
    };

    this.styles = new StyleManager();
    this.styles.init();
  }

  _getStream(input) {
    if (input instanceof nodeStream.Readable || input instanceof Readable) {
      return input;
    }
    if (typeof input === 'string') {
      return fs.createReadStream(input);
    }
    throw new Error(`Could not recognise input: ${input}`);
  }

  async read(input, options) {
    try {
      for await (const {eventType, value} of this.parse(input, options)) {
        switch (eventType) {
          case 'shared-strings':
            this.emit(eventType, value);
            break;
          case 'worksheet':
            this.emit(eventType, value);
            await value.read();
            break;
          case 'hyperlinks':
            this.emit(eventType, value);
            break;
        }
      }
      this.emit('end');
      this.emit('finished');
    } catch (error) {
      this.emit('error', error);
    }
  }

  async *[Symbol.asyncIterator]() {
    for await (const {eventType, value} of this.parse()) {
      if (eventType === 'worksheet') {
        yield value;
      }
    }
  }

  async *parse(input, options) {
    if (options) this.options = options;
    const stream = (this.stream = this._getStream(input || this.input));
    const zip = unzip.Parse({forceStream: true});
    const waitingWorkSheets = [];
    const resources = new Map();
    let failure;
    let parseError;
    let closing = false;
    let stylesReady = false;
    let sourceEnded = stream.readableEnded || (stream._readableState && stream._readableState.endEmitted);

    const fail = error => {
      if (closing || failure) return;
      failure = error;
      stream.destroy(error);
      zip.destroy(error);
      for (const resource of resources.keys()) resource.destroy(error);
    };
    const track = resource => {
      if (resource.closed || resources.has(resource)) return resource;
      resource.on('error', fail);
      const closed = new Promise(resolve => {
        resource.once('close', () => {
          resources.delete(resource);
          // unzipper can report its pipeline failure after emitting close.
          if (resource !== zip) resource.removeListener('error', fail);
          resolve();
        });
      });
      resources.set(resource, closed);
      return resource;
    };
    const push = zip.push;
    zip.push = function(entry, ...args) {
      if (entry) {
        track(entry);
        if (closing) {
          entry.destroy();
          return false;
        }
      }
      return push.call(this, entry, ...args);
    };

    try {
      // Observe source failures before piping; pipe() does not forward them.
      track(stream);
      track(zip);
      stream.once('end', onSourceEnd);
      stream.once('close', onSourceClose);
      if (stream.errored) fail(stream.errored);
      else if (stream.destroyed) onSourceClose();
      else stream.pipe(zip);

      // Native ZIP iteration preserves metadata entries under backpressure.
      for await (const entry of zip.iterator({destroyOnReturn: false})) {
        if (failure) throw failure;
        let match;
        let sheetNo;
        switch (entry.path) {
          case '_rels/.rels':
            break;
          case 'xl/_rels/workbook.xml.rels':
            await this._parseRels(entry);
            break;
          case 'xl/workbook.xml':
            await this._parseWorkbook(entry);
            break;
          case 'xl/sharedStrings.xml':
            yield* this._parseSharedStrings(entry);
            break;
          case 'xl/styles.xml':
            await this._parseStyles(entry);
            stylesReady = true;
            break;
          default:
            if (entry.path.match(/xl\/worksheets\/sheet\d+[.]xml/)) {
              match = entry.path.match(/xl\/worksheets\/sheet(\d+)[.]xml/);
              sheetNo = match[1];
              if (!waitingWorkSheets.length && this.sharedStrings && this.workbookRels && this.model &&
                  (this.options.styles !== 'cache' || stylesReady)) {
                yield* this._parseWorksheet(entry, sheetNo);
              } else {
                const worksheet = await new Promise((resolve, reject) => {
                  // The write stream owns the fd; tmp must not close a reused fd later.
                  tmp.file({detachDescriptor: true}, (error, path, fd, tempFileCleanupCallback) => {
                    if (error) return reject(error);
                    const value = {sheetNo, path, fd, tempFileCleanupCallback};
                    waitingWorkSheets.push(value);
                    return resolve(value);
                  });
                });
                if (failure) throw failure;
                const tempStream = track(fs.createWriteStream(worksheet.path, {fd: worksheet.fd}));
                worksheet.fd = null;
                await new Promise((resolve, reject) => {
                  nodeStream.pipeline(entry, tempStream, error => error ? reject(error) : resolve());
                });
              }
            } else if (entry.path.match(/xl\/worksheets\/_rels\/sheet\d+[.]xml.rels/)) {
              match = entry.path.match(/xl\/worksheets\/_rels\/sheet(\d+)[.]xml.rels/);
              sheetNo = match[1];
              yield* this._parseHyperlinks(entry, sheetNo);
            }
            break;
        }
        entry.autodrain();
      }

      if (failure) throw failure;
      for (const {sheetNo, path} of waitingWorkSheets) {
        const fileStream = track(fs.createReadStream(path));
        try {
          yield* this._parseWorksheet(fileStream, sheetNo);
        } finally {
          const closed = resources.get(fileStream);
          fileStream.destroy();
          await closed;
        }
      }
      if (failure) throw failure;
    } catch (error) {
      parseError = failure || error;
      throw parseError;
    } finally {
      closing = true;
      stream.unpipe(zip);
      stream.removeListener('end', onSourceEnd);
      stream.removeListener('close', onSourceClose);
      const pending = [...resources];
      stream.destroy();
      zip.destroy();
      for (const [resource] of pending) {
        if (resource.unpipe) resource.unpipe();
        resource.destroy();
      }
      await Promise.all(pending.map(([, closed]) => closed));
      // destroy() does not discard queued entry objects on every supported Node.
      while (zip.read() !== null) { /* release already-destroyed queued entries */ }
      zip.push = push;
      // Windows cannot unlink a file until all its read/write handles close.
      const cleanup = await Promise.allSettled(waitingWorkSheets.map(async worksheet => {
        if (worksheet.fd !== null) {
          await new Promise(resolve => fs.close(worksheet.fd, resolve));
        }
        await new Promise((resolve, reject) => {
          worksheet.tempFileCleanupCallback(error => error ? reject(error) : resolve());
        });
      }));
      const cleanupError = cleanup.find(result => result.status === 'rejected');
      if (!parseError && cleanupError) throw cleanupError.reason;
    }

    function onSourceEnd() {
      sourceEnded = true;
    }

    function onSourceClose() {
      if (!sourceEnded && !closing) {
        fail(Object.assign(new Error('Premature close of workbook input'), {code: 'ERR_STREAM_PREMATURE_CLOSE'}));
      }
    }
  }

  _emitEntry(payload) {
    if (this.options.entries === 'emit') {
      this.emit('entry', payload);
    }
  }

  async _parseRels(entry) {
    const xform = new RelationshipsXform();
    this.workbookRels = await xform.parseStream(entry.iterator({destroyOnReturn: false}));
  }

  async _parseWorkbook(entry) {
    this._emitEntry({type: 'workbook'});

    const workbook = new WorkbookXform();
    await workbook.parseStream(entry.iterator({destroyOnReturn: false}));

    this.properties = workbook.map.workbookPr;
    this.model = workbook.model;
  }

  async *_parseSharedStrings(entry) {
    this._emitEntry({type: 'shared-strings'});
    switch (this.options.sharedStrings) {
      case 'cache':
        this.sharedStrings = [];
        break;
      case 'emit':
        break;
      default:
        return;
    }

    let text = null;
    let richText = [];
    let index = 0;
    let font = null;
    for await (const events of parseSax(entry)) {
      for (const {eventType, value} of events) {
        if (eventType === 'opentag') {
          const node = value;
          switch (node.name) {
            case 'b':
              font = font || {};
              font.bold = true;
              break;
            case 'charset':
              font = font || {};
              font.charset = parseInt(node.attributes.charset, 10);
              break;
            case 'color':
              font = font || {};
              font.color = {};
              if (node.attributes.rgb) {
                font.color.argb = node.attributes.argb;
              }
              if (node.attributes.val) {
                font.color.argb = node.attributes.val;
              }
              if (node.attributes.theme) {
                font.color.theme = node.attributes.theme;
              }
              break;
            case 'family':
              font = font || {};
              font.family = parseInt(node.attributes.val, 10);
              break;
            case 'i':
              font = font || {};
              font.italic = true;
              break;
            case 'outline':
              font = font || {};
              font.outline = true;
              break;
            case 'rFont':
              font = font || {};
              font.name = node.value;
              break;
            case 'si':
              font = null;
              richText = [];
              text = null;
              break;
            case 'sz':
              font = font || {};
              font.size = parseInt(node.attributes.val, 10);
              break;
            case 'strike':
              break;
            case 't':
              text = null;
              break;
            case 'u':
              font = font || {};
              font.underline = true;
              break;
            case 'vertAlign':
              font = font || {};
              font.vertAlign = node.attributes.val;
              break;
          }
        } else if (eventType === 'text') {
          text = text ? text + value : value;
        } else if (eventType === 'closetag') {
          const node = value;
          switch (node.name) {
            case 'r':
              richText.push({
                font,
                text,
              });

              font = null;
              text = null;
              break;
            case 'si':
              if (this.options.sharedStrings === 'cache') {
                this.sharedStrings.push(richText.length ? {richText} : text);
              } else if (this.options.sharedStrings === 'emit') {
                yield {index: index++, text: richText.length ? {richText} : text};
              }

              richText = [];
              font = null;
              text = null;
              break;
          }
        }
      }
    }
  }

  async _parseStyles(entry) {
    this._emitEntry({type: 'styles'});
    if (this.options.styles === 'cache') {
      this.styles = new StyleManager();
      await this.styles.parseStream(entry.iterator({destroyOnReturn: false}));
    }
  }

  *_parseWorksheet(iterator, sheetNo) {
    this._emitEntry({type: 'worksheet', id: sheetNo});
    const worksheetReader = new WorksheetReader({
      workbook: this,
      id: sheetNo,
      iterator,
      options: this.options,
    });

    const matchingRel = (this.workbookRels || []).find(rel => rel.Target === `worksheets/sheet${sheetNo}.xml`);
    const matchingSheet = matchingRel && (this.model.sheets || []).find(sheet => sheet.rId === matchingRel.Id);
    if (matchingSheet) {
      worksheetReader.id = matchingSheet.id;
      worksheetReader.name = matchingSheet.name;
      worksheetReader.state = matchingSheet.state;
    }
    if (this.options.worksheets === 'emit') {
      yield {eventType: 'worksheet', value: worksheetReader};
    }
  }

  *_parseHyperlinks(iterator, sheetNo) {
    this._emitEntry({type: 'hyperlinks', id: sheetNo});
    const hyperlinksReader = new HyperlinkReader({
      workbook: this,
      id: sheetNo,
      iterator,
      options: this.options,
    });
    if (this.options.hyperlinks === 'emit') {
      yield {eventType: 'hyperlinks', value: hyperlinksReader};
    }
  }
}

// for reference - these are the valid values for options
WorkbookReader.Options = {
  worksheets: ['emit', 'ignore'],
  sharedStrings: ['cache', 'emit', 'ignore'],
  hyperlinks: ['cache', 'emit', 'ignore'],
  styles: ['cache', 'ignore'],
  entries: ['emit', 'ignore'],
};

module.exports = WorkbookReader;
