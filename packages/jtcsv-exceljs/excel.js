/**
 * Copyright (c) 2014-2019 Guyon Roche
 * LICENCE: MIT - please refer to LICENSE file included with this module
 * or https://github.com/exceljs/exceljs/blob/master/LICENSE
 */

if (parseInt(process.versions.node.split('.')[0], 10) < 18) {
  throw new Error(
    'jtcsv-exceljs requires Node.js 18.17 or newer'
  );
}

module.exports = require('./lib/exceljs.nodejs.js');
