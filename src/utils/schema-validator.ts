/**
 * Schema Validator Utility
 * 
 * Utility for loading and applying JSON schema validation in CLI
 */

import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { createContext, Script } from 'node:vm';
import { isEmail } from './validators';
import {
  ValidationError,
  SecurityError,
  ConfigurationError
} from '../errors';

export interface SchemaRule {
  type?: string | string[];
  required?: boolean | string[];
  min?: number;
  max?: number;
  pattern?: string | RegExp;
  enum?: any[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  items?: SchemaRule;
  properties?: Record<string, SchemaRule>;
  format?: string;
}

export interface Schema extends Record<string, any> {
  properties?: Record<string, SchemaRule>;
  required?: string[];
}

export interface ValidationErrorItem {
  row: number;
  type: string;
  field: string;
  message: string;
  value?: any;
  expected?: any;
  min?: number;
  max?: number;
  pattern?: string;
  allowed?: any[];
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrorItem[];
  warnings: any[];
  summary: {
    totalRows: number;
    validRows: number;
    errorCount: number;
    warningCount: number;
  };
}

export interface ApplySchemaValidationResult {
  valid: boolean;
  errors: Array<{ row: number; message: string; data: any }>;
  data: any[];
  summary: {
    totalRows: number;
    validRows: number;
    errorCount: number;
    errorRate: number;
  };
}

export interface Validator {
  validate(data: any[], options?: { stopOnFirstError?: boolean; transform?: boolean }): ValidationResult;
  schema?(schema: any): void;
  field?(field: string, rule: any): void;
}

const MAX_SCHEMA_PATTERN_LENGTH = 4096;
const SCHEMA_PATTERN_TIMEOUT_MS = 25;
const SCHEMA_PATTERN_SCRIPT = new Script(`
  if (pattern === null) {
    pattern = new RegExp(source, flags);
  }
  pattern.lastIndex = 0;
  pattern.test(value);
`);

/**
 * Interrupt built-in regex work, not a security sandbox for arbitrary JavaScript.
 * Only primitive strings are bound; no user code, callbacks, async work or
 * microtasks run in the private, reused context. The script is always constant.
 */
function createPatternValidator(pattern: unknown, field: string): {
  test(value: string): boolean;
  description: string;
} | undefined {
  if (pattern === undefined) {
    return undefined;
  }
  if (typeof pattern !== 'string' && !(pattern instanceof RegExp)) {
    throw new ConfigurationError(`Invalid schema pattern for field "${field}"`, { context: { field, path: field } });
  }
  const source = typeof pattern === 'string' ? pattern : pattern.source;
  const flags = typeof pattern === 'string' ? '' : pattern.flags;
  if (typeof source !== 'string' || typeof flags !== 'string') {
    throw new ConfigurationError(`Invalid schema pattern for field "${field}"`, { context: { field, path: field } });
  }
  const contextDetails = {
    field, path: field, patternLength: source.length,
    maxPatternLength: MAX_SCHEMA_PATTERN_LENGTH, timeoutMs: SCHEMA_PATTERN_TIMEOUT_MS
  };
  if (source.length > MAX_SCHEMA_PATTERN_LENGTH) {
    throw new ConfigurationError(`Schema pattern for field "${field}" exceeds ${MAX_SCHEMA_PATTERN_LENGTH} code units`, {
      context: { ...contextDetails, reason: 'SCHEMA_PATTERN_TOO_LONG' }
    });
  }

  const values = { source, flags, value: '', pattern: null };
  const context = createContext(values, { codeGeneration: { strings: false, wasm: false } });
  const run = (): boolean => {
    try {
      return SCHEMA_PATTERN_SCRIPT.runInContext(context, { timeout: SCHEMA_PATTERN_TIMEOUT_MS }) as boolean;
    } catch (error: any) {
      if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        throw new ConfigurationError(`Schema pattern for field "${field}" exceeded ${SCHEMA_PATTERN_TIMEOUT_MS}ms execution limit`, {
          context: { ...contextDetails, reason: 'SCHEMA_PATTERN_TIMEOUT' }
        });
      }
      throw new ConfigurationError(`Invalid schema pattern for field "${field}"`, { context: contextDetails });
    }
  };

  // Compile eagerly, including for empty datasets, within the same time limit.
  run();
  return {
    description: `/${source}/${flags}`,
    test(value: string): boolean {
      values.value = value;
      try {
        return run();
      } finally {
        values.value = '';
      }
    }
  };
}

/**
 * Loads JSON schema from file or string
 * 
 * @param schemaPathOrJson - Path to JSON file or JSON string
 * @returns Parsed JSON schema
 */
export function loadSchema(schemaPathOrJson: string): Schema {
  if (!schemaPathOrJson || typeof schemaPathOrJson !== 'string') {
    throw new ValidationError('Schema must be a string (JSON or file path)');
  }
  
  let schemaString = schemaPathOrJson;
  
  // Check if it's a file path (ends with .json or contains path separators)
  const isFilePath = schemaPathOrJson.endsWith('.json') || 
                     schemaPathOrJson.includes('/') || 
                     schemaPathOrJson.includes('\\');
  
  if (isFilePath) {
    // Validate file path
    const safePath = path.resolve(schemaPathOrJson);
    
    // Prevent directory traversal
    const normalizedPath = path.normalize(schemaPathOrJson);
    if (normalizedPath.includes('..') || 
        /\\\.\.\\|\/\.\.\//.test(schemaPathOrJson) ||
        schemaPathOrJson.startsWith('..') ||
        schemaPathOrJson.includes('/..')) {
      throw new SecurityError('Directory traversal detected in schema file path');
    }
    
    // Check file exists and has .json extension
    if (!fs.existsSync(safePath)) {
      throw new ValidationError(`Schema file not found: ${schemaPathOrJson}`);
    }
    
    if (!safePath.toLowerCase().endsWith('.json')) {
      throw new ValidationError('Schema file must have .json extension');
    }
    
    try {
      schemaString = fs.readFileSync(safePath, 'utf8');
    } catch (error: any) {
      if (error.code === 'EACCES') {
        throw new SecurityError(`Permission denied reading schema file: ${schemaPathOrJson}`);
      }
      throw new ValidationError(`Failed to read schema file: ${error.message}`);
    }
  }
  
  // Parse JSON schema
  try {
    const schema = JSON.parse(schemaString) as Schema;
    
    // Validate basic schema structure
    if (typeof schema !== 'object' || schema === null) {
      throw new ValidationError('Schema must be a JSON object');
    }
    
    return schema;
  } catch (error: any) {
    if (error instanceof SyntaxError) {
      throw new ValidationError(`Invalid JSON in schema: ${error.message}`);
    }
    throw new ValidationError(`Failed to parse schema: ${error.message}`);
  }
}

/**
 * Creates a simple validator for fallback when @jtcsv/validator is not available
 */
function createSimpleValidator(schema: Schema): Validator {
  const rules = Object.entries(schema).map(([field, rule]) => ({
    field, rule, pattern: createPatternValidator(rule.pattern, field)
  }));
  return {
    validate(data: any[], options: { stopOnFirstError?: boolean; transform?: boolean } = {}): ValidationResult {
      const errors: ValidationErrorItem[] = [];
      const warnings: any[] = [];
      
      if (!Array.isArray(data)) {
        return {
          valid: false,
          errors: [{ 
            row: 0, 
            type: 'INVALID_DATA', 
            field: '', 
            message: 'Data must be an array' 
          }],
          warnings: [],
          summary: {
            totalRows: 0,
            validRows: 0,
            errorCount: 1,
            warningCount: 0
          }
        };
      }
      
      for (let i = 0; i < data.length; i++) {
        const row = data[i];
        
        for (const { field, rule, pattern } of rules) {
          const value = row[field];
          
          // Check required
          if (rule.required && (value === undefined || value === null || value === '')) {
            errors.push({
              row: i + 1,
              type: 'REQUIRED',
              field,
              message: `Field "${field}" is required`,
              value
            });
            continue;
          }
          
          // Skip further validation if value is empty and not required
          if (value === undefined || value === null || value === '') {
            continue;
          }
          
          // Check type
          if (rule.type) {
            const types = Array.isArray(rule.type) ? rule.type : [rule.type];
            let typeValid = false;
            
            for (const type of types) {
              if (checkType(value, type)) {
                typeValid = true;
                break;
              }
            }
            
            if (!typeValid) {
              errors.push({
                row: i + 1,
                type: 'TYPE',
                field,
                message: `Field "${field}" must be of type ${types.join(' or ')}`,
                value,
                expected: types
              });
            }
          }
          
          // Check min/max for strings
          if (rule.min !== undefined && typeof value === 'string' && value.length < rule.min) {
            errors.push({
              row: i + 1,
              type: 'MIN_LENGTH',
              field,
              message: `Field "${field}" must be at least ${rule.min} characters`,
              value,
              min: rule.min
            });
          }
          
          if (rule.max !== undefined && typeof value === 'string' && value.length > rule.max) {
            errors.push({
              row: i + 1,
              type: 'MAX_LENGTH',
              field,
              message: `Field "${field}" must be at most ${rule.max} characters`,
              value,
              max: rule.max
            });
          }
          
          // Check min/max for numbers
          if (rule.min !== undefined && typeof value === 'number' && value < rule.min) {
            errors.push({
              row: i + 1,
              type: 'MIN_VALUE',
              field,
              message: `Field "${field}" must be at least ${rule.min}`,
              value,
              min: rule.min
            });
          }
          
          if (rule.max !== undefined && typeof value === 'number' && value > rule.max) {
            errors.push({
              row: i + 1,
              type: 'MAX_VALUE',
              field,
              message: `Field "${field}" must be at most ${rule.max}`,
              value,
              max: rule.max
            });
          }
          
          // Check pattern
          if (pattern && typeof value === 'string') {
            if (!pattern.test(value)) {
              errors.push({
                row: i + 1,
                type: 'PATTERN',
                field,
                message: `Field "${field}" must match pattern`,
                value,
                pattern: pattern.description
              });
            }
          }
          
          // Check enum
          if (rule.enum && Array.isArray(rule.enum) && !rule.enum.includes(value)) {
            errors.push({
              row: i + 1,
              type: 'ENUM',
              field,
              message: `Field "${field}" must be one of: ${rule.enum.join(', ')}`,
              value,
              allowed: rule.enum
            });
          }
        }
      }
      
      return {
        valid: errors.length === 0,
        errors,
        warnings,
        summary: {
          totalRows: data.length,
          validRows: data.length - errors.length,
          errorCount: errors.length,
          warningCount: warnings.length
        }
      };
    }
  };
}

/**
 * Checks if value matches type
 */
export function checkType(value: any, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && !isNaN(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return Number.isInteger(value);
    case 'float':
      return typeof value === 'number' && !Number.isInteger(value);
    case 'date':
      return value instanceof Date && !isNaN(value.getTime());
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return false;
  }
}

/**
 * Creates a validation hook for use with csvToJson/jsonToCsv hooks system
 * 
 * @param schema - Schema object or path to schema file
 * @returns Validation hook function
 */
export function createValidationHook(schema: string | Schema): (row: any, index: number, context: any) => any {
  let schemaObj: Schema;
  
  if (typeof schema === 'string') {
    // Load schema from file or JSON string
    schemaObj = loadSchema(schema);
  } else if (typeof schema === 'object' && schema !== null) {
    // Use provided schema object
    schemaObj = schema;
  } else {
    throw new ValidationError('Schema must be an object or a path to a JSON file');
  }

  const validators = createSchemaValidators(schemaObj);
  
  // Return a hook function compatible with hooks.perRow
  return function (row: any, index: number, context: any): any {
    try {
      validateSchemaRow(row, validators, index + 1, '');
      return row;
    } catch (error: any) {
      if (error instanceof ValidationError) {
        throw new ValidationError(`Row ${index + 1}: ${error.message}`, { context: error.context });
      }
      throw error;
    }
  };
}

/**
 * Applies schema validation to data array
 * 
 * @param data - Array of data to validate
 * @param schema - Schema object or path to schema file
 * @returns Validation result
 */
export function applySchemaValidation(data: any[], schema: string | Schema): ApplySchemaValidationResult {
  if (!Array.isArray(data)) {
    throw new ValidationError('Data must be an array');
  }
  
  const validationHook = createValidationHook(schema);
  const errors: Array<{ row: number; message: string; data: any }> = [];
  const validatedData: any[] = [];
  
  for (let i = 0; i < data.length; i++) {
    try {
      const validatedRow = validationHook(data[i], i, { operation: 'validate' });
      validatedData.push(validatedRow);
    } catch (error: any) {
      if (error instanceof ValidationError) {
        errors.push({
          row: i + 1,
          message: error.message,
          data: data[i]
        });
      } else {
        throw error;
      }
    }
  }
  
  return {
    valid: errors.length === 0,
    errors,
    data: validatedData,
    summary: {
      totalRows: data.length,
      validRows: validatedData.length,
      errorCount: errors.length,
      errorRate: data.length > 0 ? (errors.length / data.length) * 100 : 0
    }
  };
}

/**
 * Creates a TransformHooks instance with validation
 * 
 * @param schema - Schema object or path to schema file
 * @returns TransformHooks instance
 */
export function createValidationHooks(schema: Schema): any {
  const { TransformHooks } = require('../core/transform-hooks');
  const hooks = new TransformHooks();
  
  const validationHook = createValidationHook(schema);
  hooks.perRow(validationHook);
  
  return hooks;
}

/**
 * Creates schema validators from JSON schema
 *
 * @param schema - JSON schema
 * @returns Validators object
 */
export function createSchemaValidators(schema: Schema): Record<string, any> {
  return compileSchemaValidators(schema, '');
}

function compileSchemaValidators(schema: Schema, pathPrefix: string): Record<string, any> {
  const validators: Record<string, any> = {};

  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new ConfigurationError('schema must be an object');
  }

  // Handle both JSON Schema format and simple format
  const jsonSchema = Object.prototype.hasOwnProperty.call(schema, 'properties') || Array.isArray(schema.required);
  const properties = jsonSchema ? (schema.properties === undefined ? {} : schema.properties) : schema;
  const requiredFields = jsonSchema ? (schema.required ?? []) : [];

  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    throw new ConfigurationError('schema.properties must be an object');
  }
  if (!Array.isArray(requiredFields) || requiredFields.some(field => typeof field !== 'string')) {
    throw new ConfigurationError('schema.required must be an array of field names');
  }
  if (jsonSchema) {
    for (const key of Object.keys(schema)) {
      if (!['properties', 'required', 'type', 'title', 'description', '$schema'].includes(key)) {
        throw new ConfigurationError(`Unsupported schema keyword "${key}"`);
      }
    }
    if (schema.type !== undefined && schema.type !== 'object') {
      throw new ConfigurationError('Row schema type must be "object"');
    }
  }

  const definitions = new Map<string, SchemaRule>(Object.entries(properties));
  for (const field of requiredFields) {
    if (!definitions.has(field)) {
      definitions.set(field, {});
    }
  }

  for (const [key, definition] of definitions) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new ConfigurationError(`Schema rule for field "${key}" must be an object`);
    }
    const supportedRules = ['type', 'required', 'min', 'max', 'pattern', 'enum', 'minLength', 'maxLength',
      'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minItems', 'maxItems',
      'uniqueItems', 'items', 'properties', 'format'];
    for (const rule of Object.keys(definition)) {
      if (!supportedRules.includes(rule)) {
        throw new ConfigurationError(`Unsupported schema rule "${rule}" for field "${key}"`);
      }
    }
    for (const rule of ['min', 'max', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
      'multipleOf', 'minItems', 'maxItems'] as const) {
      if (definition[rule] !== undefined && (typeof definition[rule] !== 'number' || !Number.isFinite(definition[rule]))) {
        throw new ConfigurationError(`Schema ${rule} for field "${key}" must be a finite number`);
      }
    }
    if (definition.multipleOf !== undefined && definition.multipleOf <= 0) {
      throw new ConfigurationError(`Schema multipleOf for field "${key}" must be positive`);
    }
    if (definition.enum !== undefined && !Array.isArray(definition.enum)) {
      throw new ConfigurationError(`Schema enum for field "${key}" must be an array`);
    }
    if (definition.required !== undefined && typeof definition.required !== 'boolean'
      && !(definition.type === 'object' && Array.isArray(definition.required))) {
      throw new ConfigurationError(`Schema required for field "${key}" must be a boolean or nested field-name array`);
    }
    const types = definition.type === undefined ? [] : Array.isArray(definition.type) ? definition.type : [definition.type];
    if (types.some(type => !['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'].includes(type))) {
      throw new ConfigurationError(`Unsupported schema type for field "${key}"`);
    }
    if (definition.format !== undefined && !['date-time', 'email', 'uri'].includes(definition.format)) {
      throw new ConfigurationError(`Unsupported schema format for field "${key}": ${definition.format}`);
    }
    const fieldPath = pathPrefix + key;
    const pattern = createPatternValidator(definition.pattern, fieldPath);
    const itemValidator = definition.items ? compileSchemaValidators({ '': definition.items }, `${fieldPath}[]`)[''] : null;
    const nestedValidators = definition.properties ? compileSchemaValidators({
      properties: definition.properties, required: Array.isArray(definition.required) ? definition.required : []
    }, `${fieldPath}.`) : null;
    const validator: any = {
      type: definition.type,
      required: definition.required === true || requiredFields.includes(key)
    };

    // Add format function for dates and other formats
    if (definition.type === 'string' && definition.format) {
      validator.format = (value: any) => {
        // Handle date-time format
        if (definition.format === 'date-time') {
          if (value instanceof Date) {
            return value.toISOString();
          }
          /* istanbul ignore next */
          if (typeof value === 'string') {
            // Try to parse as date
            const date = new Date(value);
            if (!isNaN(date.getTime())) {
              return date.toISOString();
            }
          }
        }
        // Handle email format
        if (definition.format === 'email') {
          if (typeof value === 'string') {
            return value.toLowerCase().trim();
          }
        }
        // Handle uri format
        if (definition.format === 'uri') {
          if (typeof value === 'string') {
            return value.trim();
          }
        }
        return value;
      };
    }

    // Add validation function
    validator.validate = (value: any) => {
      if (value === null || value === undefined || value === '') {
        return !validator.required;
      }

      if (types.length && !types.some(type => type === 'null' ? value === null : checkType(value, type)
        || (type === 'string' && definition.format === 'date-time' && value instanceof Date && !isNaN(value.getTime())))) {
        return false;
      }

      // Type validation
      if (definition.type === 'string' && typeof value !== 'string') {
        // For date-time format, also accept Date objects
        if (definition.format === 'date-time' && value instanceof Date) {
          return true;
        }
        return false;
      }
      if (definition.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
        return false;
      }
      if (definition.type === 'integer' && (!Number.isInteger(value) || typeof value !== 'number')) {
        return false;
      }
      if (definition.type === 'boolean' && typeof value !== 'boolean') {
        return false;
      }
      if (definition.type === 'array' && !Array.isArray(value)) {
        return false;
      }
      if (definition.type === 'object' && (typeof value !== 'object' || value === null || Array.isArray(value))) {
        return false;
      }

      // Additional constraints for strings
      if (typeof value === 'string') {
        if ((definition.minLength ?? definition.min) !== undefined && value.length < (definition.minLength ?? definition.min)!) {
          return false;
        }
        if ((definition.maxLength ?? definition.max) !== undefined && value.length > (definition.maxLength ?? definition.max)!) {
          return false;
        }
        if (pattern && !pattern.test(value)) {
          return false;
        }
        if (definition.format === 'email' && (value !== value.trim() || !isEmail(value))) {
          return false;
        }
        if (definition.format === 'date-time' && isNaN(new Date(value).getTime())) {
          return false;
        }
        if (definition.format === 'uri') {
          try {
            new URL(value);
          } catch {
            return false;
          }
        }
      }

      // Additional constraints for numbers
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          return false;
        }
        if ((definition.minimum ?? definition.min) !== undefined && value < (definition.minimum ?? definition.min)!) {
          return false;
        }
        if ((definition.maximum ?? definition.max) !== undefined && value > (definition.maximum ?? definition.max)!) {
          return false;
        }
        if (definition.exclusiveMinimum !== undefined && value <= definition.exclusiveMinimum) {
          return false;
        }
        if (definition.exclusiveMaximum !== undefined && value >= definition.exclusiveMaximum) {
          return false;
        }
        if (definition.multipleOf !== undefined && value % definition.multipleOf !== 0) {
          return false;
        }
      }

      // Additional constraints for arrays
      if (Array.isArray(value)) {
        if (definition.minItems !== undefined && value.length < definition.minItems) {
          return false;
        }
        if (definition.maxItems !== undefined && value.length > definition.maxItems) {
          return false;
        }
        if (definition.uniqueItems && new Set(value).size !== value.length) {
          return false;
        }
        // Validate array items if schema is provided
        if (itemValidator) {
          for (const item of value) {
            if (!itemValidator.validate(item)) {
              return false;
            }
          }
        }
      }

      // Additional constraints for objects
      if (typeof value === 'object' && !Array.isArray(value) && nestedValidators) {
        for (const [nestedKey, nestedValidator] of Object.entries(nestedValidators)) {
          if (value[nestedKey] !== undefined && !nestedValidator.validate(value[nestedKey])) {
            return false;
          }
          if (nestedValidator.required && value[nestedKey] === undefined) {
            return false;
          }
        }
      }

      // Check enum
      if (definition.enum && !definition.enum.includes(value)) {
        return false;
      }

      return true;
    };

    Object.defineProperty(validators, key, { value: validator, enumerable: true, configurable: true, writable: true });
  }

  return validators;
}

/** Validate normalized, renamed fields before any user row transforms. */
export function validateSchemaRow(
  row: Record<string, any>,
  validators: Record<string, any>,
  lineNumber: number,
  line: string,
  headers?: string[]
): void {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) {
    throw new ValidationError(`Row at line ${lineNumber} must be a non-null object`, {
      context: { value: row, lineNumber, column: null, row: line.substring(0, 100) }
    });
  }
  const fieldHeaders = headers ?? Object.keys(row);
  for (const [field, validator] of Object.entries(validators)) {
    const value = Object.prototype.hasOwnProperty.call(row, field) ? row[field] : undefined;
    if (!validator.validate(value)) {
      const column = fieldHeaders.indexOf(field) + 1;
      throw new ValidationError(`Invalid value for field "${field}" at line ${lineNumber}`, {
        context: { field, value, lineNumber, column: column || null, row: line.substring(0, 100) }
      });
    }
    if (validator.format && value !== undefined && value !== null) {
      Object.defineProperty(row, field, { value: validator.format(value), enumerable: true, configurable: true, writable: true });
    }
  }
}

/**
 * Async version of loadSchema that reads file asynchronously
 * 
 * @param schemaPathOrJson - Path to JSON file or JSON string
 * @returns Promise with parsed JSON schema
 */
export async function loadSchemaAsync(schemaPathOrJson: string): Promise<Schema> {
  if (!schemaPathOrJson || typeof schemaPathOrJson !== 'string') {
    throw new ValidationError('Schema must be a string (JSON or file path)');
  }
  
  let schemaString = schemaPathOrJson;
  
  // Check if it's a file path (ends with .json or contains path separators)
  const isFilePath = schemaPathOrJson.endsWith('.json') || 
                     schemaPathOrJson.includes('/') || 
                     schemaPathOrJson.includes('\\');
  
  if (isFilePath) {
    // Validate file path
    const safePath = path.resolve(schemaPathOrJson);
    
    // Prevent directory traversal
    const normalizedPath = path.normalize(schemaPathOrJson);
    if (normalizedPath.includes('..') || 
        /\\\.\.\\|\/\.\.\//.test(schemaPathOrJson) ||
        schemaPathOrJson.startsWith('..') ||
        schemaPathOrJson.includes('/..')) {
      throw new SecurityError('Directory traversal detected in schema file path');
    }
    
    // Check file exists and has .json extension
    try {
      await fsPromises.access(safePath);
    } catch {
      throw new ValidationError(`Schema file not found: ${schemaPathOrJson}`);
    }
    
    if (!safePath.toLowerCase().endsWith('.json')) {
      throw new ValidationError('Schema file must have .json extension');
    }
    
    try {
      schemaString = await fsPromises.readFile(safePath, 'utf8');
    } catch (error: any) {
      if (error.code === 'EACCES') {
        throw new SecurityError(`Permission denied reading schema file: ${schemaPathOrJson}`);
      }
      throw new ValidationError(`Failed to read schema file: ${error.message}`);
    }
  }
  
  // Parse JSON schema
  try {
    const schema = JSON.parse(schemaString) as Schema;
    
    // Validate basic schema structure
    if (typeof schema !== 'object' || schema === null) {
      throw new ValidationError('Schema must be a JSON object');
    }
    
    return schema;
  } catch (error: any) {
    if (error instanceof SyntaxError) {
      throw new ValidationError(`Invalid JSON in schema: ${error.message}`);
    }
    throw new ValidationError(`Failed to parse schema: ${error.message}`);
  }
}

/**
 * Async schema loading with sequential validation for every dataset size.
 * This fallback preserves synchronous result ordering, formatting and errors;
 * it does not offload CPU work or depend on an unavailable validation worker.
 * 
 * @param data - Array of data to validate
 * @param schema - Schema object or path to schema file
 * @returns Promise with validation result
 */
export async function applySchemaValidationAsync(
  data: any[], 
  schema: string | Schema
): Promise<ApplySchemaValidationResult> {
  if (!Array.isArray(data)) {
    throw new ValidationError('Data must be an array');
  }
  
  const schemaObj = typeof schema === 'string' ? await loadSchemaAsync(schema) : schema;
  return applySchemaValidation(data, schemaObj);
}

/**
 * Creates an async validation hook that can be used with async hooks
 * 
 * @param schema - Schema object or path to schema file
 * @returns Async validation hook function
 */
export function createAsyncValidationHook(schema: string | Schema): (row: any, index: number, context: any) => Promise<unknown> {
  const syncHook = createValidationHook(schema);
  
  return async function (row: any, index: number, context: any): Promise<unknown> {
    return Promise.resolve(syncHook(row, index, context));
  };
}

export default {
  loadSchema,
  loadSchemaAsync,
  createValidationHook,
  createAsyncValidationHook,
  applySchemaValidation,
  applySchemaValidationAsync,
  createValidationHooks,
  checkType,
  createSchemaValidators
};
