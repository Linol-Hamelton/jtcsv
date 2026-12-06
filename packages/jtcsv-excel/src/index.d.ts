/**
 * TypeScript definitions для JTCSV Excel
 * 
 * @version 1.0.0
 * @date 2026-01-23
 */

import type * as ExcelJSModule from 'jtcsv-exceljs';
import type { CsvToJsonOptions, JsonToCsvOptions } from 'jtcsv';

declare class JtcsvExcel {
  static fromExcel(input: string | Buffer, options?: JtcsvExcel.ExcelToJsonOptions): Promise<any[]>;
  static toExcel(data: any[], output?: string | null, options?: JtcsvExcel.JsonToExcelOptions): Promise<string | Buffer>;
  static excelToCsv(input: string | Buffer, options?: JtcsvExcel.ExcelToJsonOptions & { csvOptions?: JsonToCsvOptions }): Promise<string>;
  static csvToExcel(csv: string, output?: string | null, options?: { csvOptions?: CsvToJsonOptions; excelOptions?: JtcsvExcel.JsonToExcelOptions }): Promise<string | Buffer>;
  static readMultipleSheets(input: string | Buffer, options?: JtcsvExcel.ExcelToJsonOptions): Promise<Record<string, JtcsvExcel.SheetData>>;
  static createMultiSheetExcel(sheetsData: Record<string, any[]>, output?: string | null, options?: JtcsvExcel.JsonToExcelOptions): Promise<string | Buffer>;
  static exportWithFormatting(data: any[], formatting?: JtcsvExcel.ExportFormattingOptions, output?: string | null): Promise<string | Buffer>;
  static getExcelMetadata(input: string | Buffer): Promise<JtcsvExcel.ExcelMetadata>;
  static createTemplate(headers: string[], options?: JtcsvExcel.TemplateOptions): Promise<Buffer>;
  static createJtcsvPlugin(): any;
  static jtcsvPlugin: typeof JtcsvExcel.createJtcsvPlugin;
  static ExcelJS: typeof ExcelJSModule;
}

declare namespace JtcsvExcel {

  export interface ExcelToJsonOptions {
    sheetNumber?: number;
    sheetName?: string | null;
    hasHeaders?: boolean;
    headerRow?: number;
    dataStartRow?: number;
    includeEmptyRows?: boolean;
    columnMapping?: Record<string, string>;
    valueTransformers?: Record<string, (value: any, row: number, col: number) => any>;
  }

  export interface JsonToExcelOptions {
    sheetName?: string;
    includeHeaders?: boolean;
    headers?: string[] | null;
    columnStyles?: Record<string, Partial<ExcelJSModule.Style>>;
    headerStyle?: Partial<ExcelJSModule.Style>;
    autoWidth?: boolean;
    freezeHeader?: boolean;
    returnBuffer?: boolean;
  }

  export interface FormattingRule {
    condition: (value: any, row: any, rowIndex: number) => boolean;
    style: Partial<ExcelJSModule.Style>;
  }

  export interface ExportFormattingOptions {
    headerStyle?: Partial<ExcelJSModule.Style>;
    rules?: Record<string, FormattingRule[]>;
    numberFormat?: string;
    dateFormat?: string;
    addFilters?: boolean;
  }

  export interface SheetData {
    id: number;
    name: string;
    data: any[];
    rowCount: number;
    columnCount: number;
  }

  export interface ExcelMetadata {
    creator: string;
    lastModifiedBy: string;
    created: Date;
    modified: Date;
    lastPrinted?: Date;
    company?: string;
    manager?: string;
    title?: string;
    subject?: string;
    keywords?: string;
    category?: string;
    description?: string;
    language?: string;
    revision?: number;
    contentStatus?: string;
    worksheets: Array<{
      id: number;
      name: string;
      state: string;
      rowCount: number;
      columnCount: number;
      dimensions: ExcelJSModule.Range;
      hasHeaderRow: boolean;
      properties: any;
    }>;
  }

  export interface TemplateOptions {
    sheetName?: string;
    instructions?: string;
    exampleData?: any[];
    validationRules?: Record<string, string[]>;
  }

}

export = JtcsvExcel;


