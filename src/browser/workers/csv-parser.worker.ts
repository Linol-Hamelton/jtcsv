// Web Worker для обработки CSV
// Работает в отдельном потоке, не блокируя основной

// Импорт функций парсинга (они будут bundled вместе с worker)
import { csvToJson } from '../csv-to-json-browser';
import { jsonToCsv } from '../json-to-csv-browser';
import { ConfigurationError } from '../errors-browser';

const textDecoder = new TextDecoder('utf-8');

// Кеш для повторного использования результатов
const cache = new Map<string, { data: any[]; timestamp: number; bytes: number }>();
let cacheBytes = 0;
let cacheLimits = { cacheMaxEntries: 50, cacheMaxBytes: 16 * 1024 * 1024, cacheTtl: 300000 };

// Статистика worker
const stats = {
  tasksProcessed: 0,
  cacheHits: 0,
  cacheMisses: 0,
  cacheEvictions: 0,
  cacheExpirations: 0,
  totalProcessingTime: 0,
  averageProcessingTime: 0
};

/**
 * Генерация ключа кеша для CSV строки
 * @param {string} csv - CSV строка
 * @param {Object} options - Опции парсинга
 * @returns {string} Ключ кеша
 */
function generateCacheKey(csv, options): string | null {
  // Only JSON-safe plain options have a lossless serialized identity. Never
  // reuse results for callbacks, cyclic/rich values or side-effecting hooks.
  const visited = new Set();
  const isJson = (value): boolean => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return true;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value);
    }
    if (typeof value !== 'object' || visited.has(value)) {
      return false;
    }
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      return false;
    }
    visited.add(value);
    const valid = Reflect.ownKeys(value).every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
      return !descriptor.enumerable || (typeof key === 'string' && !descriptor.get && !descriptor.set && isJson(descriptor.value));
    });
    visited.delete(value);
    return valid;
  };
  if (!cacheLimits.cacheMaxEntries || !cacheLimits.cacheMaxBytes || csv.length * 2 > cacheLimits.cacheMaxBytes ||
      options.hooks || options.transform || options.schema || options.warnExtraFields || options.memoryWarningThreshold !== undefined || !isJson(options)) {
    return null;
  }
  const key = JSON.stringify([csv, options]);
  return key.length * 2 <= cacheLimits.cacheMaxBytes ? key : null;
}

/**
 * Очистка устаревших записей кеша
 */
function cleanupCache() {
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (now - entry.timestamp >= cacheLimits.cacheTtl) {
      cache.delete(key);
      cacheBytes -= entry.bytes;
      stats.cacheExpirations++;
    }
  }

  // FIFO insertion order is deterministic even when timestamps are equal.
  while (cache.size > cacheLimits.cacheMaxEntries || cacheBytes > cacheLimits.cacheMaxBytes) {
    const key = cache.keys().next().value!;
    cacheBytes -= cache.get(key)!.bytes;
    cache.delete(key);
    stats.cacheEvictions++;
  }
}

function configureCache(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('Worker cache options must be an object');
  }
  const limits = { ...cacheLimits, ...options };
  for (const [name, value] of Object.entries(limits)) {
    if (!['cacheMaxEntries', 'cacheMaxBytes', 'cacheTtl'].includes(name) ||
        !Number.isSafeInteger(value) || value < (name === 'cacheTtl' ? 1 : 0)) {
      throw new ConfigurationError(`Invalid worker cache option ${name}`);
    }
  }
  cacheLimits = limits;
  cleanupCache();
}

/**
 * Парсинг CSV с кешированием и прогрессом
 * @param {string} csv - CSV строка
 * @param {Object} options - Опции парсинга
 * @param {Function} sendProgress - Функция отправки прогресса
 * @returns {Array<Object>} JSON данные
 */
function parseCSVWithProgress(csv, options, sendProgress) {
  const startTime = performance.now();
  
  // Проверка кеша
  cleanupCache();
  const cacheKey = generateCacheKey(csv, options);
  if (cacheKey !== null && cache.has(cacheKey)) {
    const cached = cache.get(cacheKey)!;
    stats.cacheHits++;
    
    // Отправка мгновенного прогресса для кешированных данных
    if (sendProgress) {
      sendProgress({
        processed: cached.data.length,
        total: cached.data.length,
        percentage: 100,
        fromCache: true
      });
    }
    
    return cached.data.map(row => ({ ...row }));
  }
  
  stats.cacheMisses++;
  
  // Keep the header and quoted multiline records in one tokenizer invocation.
  // This is off-main-thread batch parsing, not incremental File streaming.
  const result = csvToJson(csv, options);
  if (sendProgress) {
    const elapsed = (performance.now() - startTime) / 1000;
    sendProgress({
      processed: result.length,
      total: result.length,
      percentage: 100,
      speed: elapsed > 0 ? result.length / elapsed : 0,
      elapsed
    });
  }
  
  // Сохранение в кеш
  if (cacheKey !== null) {
    // Account UTF-16 key + serialized result bytes, not JS-engine heap overhead.
    const bytes = 2 * (cacheKey.length + JSON.stringify(result).length);
    if (bytes <= cacheLimits.cacheMaxBytes) {
      cache.set(cacheKey, { data: result.map(row => ({ ...row })), timestamp: Date.now(), bytes });
      cacheBytes += bytes;
    }
  }
  
  // Очистка кеша если нужно
  cleanupCache();
  
  // Обновление статистики
  const processingTime = performance.now() - startTime;
  stats.tasksProcessed++;
  stats.totalProcessingTime += processingTime;
  stats.averageProcessingTime = stats.totalProcessingTime / stats.tasksProcessed;
  
  return result;
}

/**
 * Конвертация JSON в CSV
 * @param {Array<Object>} jsonData - JSON данные
 * @param {Object} options - Опции конвертации
 * @returns {string} CSV строка
 */
function convertJSONToCSV(jsonData, options) {
  return jsonToCsv(jsonData, options);
}

/**
 * Валидация CSV строки
 * @param {string} csv - CSV строка
 * @param {Object} options - Опции валидации
 * @returns {Object} Результат валидации
 */
function validateCSV(csv, options) {
  const startTime = performance.now();
  
  try {
    const result = csvToJson(csv, options);
    
    const processingTime = performance.now() - startTime;
    
    return {
      valid: true,
      sampleSize: result.length,
      estimatedTotalRows: result.length,
      processingTime: processingTime,
      estimatedFullProcessingTime: processingTime
    };
  } catch (error) {
    return {
      valid: false,
      error: error.message,
      processingTime: performance.now() - startTime
    };
  }
}

/**
 * Получение статистики worker
 * @returns {Object} Статистика
 */
function getStats() {
  cleanupCache();
  return {
    ...stats,
    cacheSize: cache.size,
    cacheBytes,
    ...cacheLimits
  };
}

/**
 * Очистка кеша worker
 */
function clearCache() {
  cache.clear();
  cacheBytes = 0;
  stats.cacheHits = 0;
  stats.cacheMisses = 0;
  stats.cacheEvictions = 0;
  stats.cacheExpirations = 0;
}

function decodeCsvInput(input) {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return textDecoder.decode(new Uint8Array(input));
  }
  if (ArrayBuffer.isView(input)) {
    return textDecoder.decode(input);
  }
  throw new Error('Invalid CSV input type');
}

// Обработчик сообщений от основного потока
self.onmessage = function (event) {
  const { data } = event;
  
  switch (data.type) {
  case 'INIT':
    try {
      configureCache(data.options);
      self.postMessage({ type: 'INITIALIZED' });
    } catch (error) {
      self.postMessage({ type: 'ERROR', code: error.code, message: error.message, details: error.details });
    }
    break;
  case 'EXECUTE':
    handleExecute(data);
    break;
      
  case 'GET_STATS':
    self.postMessage({
      type: 'STATS',
      taskId: data.taskId,
      data: getStats()
    });
    break;
      
  case 'CLEAR_CACHE':
    clearCache();
    self.postMessage({
      type: 'CACHE_CLEARED',
      taskId: data.taskId
    });
    break;
      
  default:
    self.postMessage({
      type: 'ERROR',
      taskId: data.taskId,
      message: `Unknown command: ${data.type}`
    });
  }
};

/**
 * Обработка команды EXECUTE
 * @param {Object} commandData - Данные команды
 */
function handleExecute(commandData) {
  const { taskId, method, args = [], options = {} } = commandData;
  
  try {
    switch (method) {
    case 'parseCSV': {
      const [csvInput, parseOptions] = args;
      const csv = decodeCsvInput(csvInput);
        
      // Функция отправки прогресса
      const sendProgress = (progress) => {
        self.postMessage({
          type: 'PROGRESS',
          taskId,
          ...progress
        });
      };
        
      const result = parseCSVWithProgress(csv, { ...options, ...parseOptions }, sendProgress);
        
      self.postMessage({
        type: 'RESULT',
        taskId,
        data: result
      });
      break;
    }
        
    case 'jsonToCSV': {
      const [jsonData, csvOptions] = args;
      const result = convertJSONToCSV(jsonData, { ...options, ...csvOptions });
        
      self.postMessage({
        type: 'RESULT',
        taskId,
        data: result
      });
      break;
    }
        
    case 'validateCSV': {
      const [csv, validateOptions] = args;
      const result = validateCSV(csv, { ...options, ...validateOptions });
        
      self.postMessage({
        type: 'RESULT',
        taskId,
        data: result
      });
      break;
    }
        
    case 'autoDetectDelimiter': {
      const [csv] = args;
      // Простая реализация автоопределения
      const delimiters = [';', ',', '\t', '|'];
      let bestDelimiter = ';';
      let maxCount = 0;
        
      const firstLine = csv.split('\n')[0] || '';
        
      for (const delim of delimiters) {
        const count = (firstLine.match(new RegExp(`[${delim}]`, 'g')) || []).length;
        if (count > maxCount) {
          maxCount = count;
          bestDelimiter = delim;
        }
      }
        
      self.postMessage({
        type: 'RESULT',
        taskId,
        data: bestDelimiter
      });
      break;
    }

    case 'getStats':
      self.postMessage({ type: 'RESULT', taskId, data: getStats() });
      break;

    case 'clearCache':
      clearCache();
      self.postMessage({ type: 'RESULT', taskId, data: null });
      break;
        
    default:
      throw new Error(`Unknown method: ${method}`);
    }
  } catch (error) {
    self.postMessage({
      type: 'ERROR',
      taskId,
      name: error.name,
      message: error.message,
      stack: error.stack,
      code: error.code,
      details: error.details
    });
  }
}

// Инициализация worker
self.postMessage({ type: 'READY' });

// Экспорт для тестирования
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseCSVWithProgress,
    convertJSONToCSV,
    validateCSV,
    getStats,
    clearCache
  };
}
