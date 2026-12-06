/**
 * jtcsv-react — hand-written .d.ts (mirrors src/index.ts public surface).
 */

import * as React from 'react';
import type {
  CsvImportSource,
  CsvImportStreamOptions,
  CsvImportReport,
  CsvImportProgress,
} from 'jtcsv/import/stream';

export type {
  CsvImportSource,
  CsvImportStreamOptions,
  CsvImportReport,
  CsvImportProgress,
} from 'jtcsv/import/stream';

export interface UseCsvImportOptions extends CsvImportStreamOptions {
  onComplete?: (report: CsvImportReport) => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}

export type CsvImportStatus = 'idle' | 'inspecting' | 'complete' | 'cancelled' | 'error';

export interface UseCsvImportReturn {
  inspect: (source: CsvImportSource, overrides?: CsvImportStreamOptions) => Promise<CsvImportReport | null>;
  cancel: () => void;
  reset: () => void;
  report: CsvImportReport | null;
  progress: CsvImportProgress | null;
  error: Error | null;
  status: CsvImportStatus;
  isInspecting: boolean;
}

/**
 * Options and callbacks are snapshotted from the latest render on each inspect.
 * Cancellation returns null; onError rejections propagate while still current.
 */
export function useCsvImport(options?: UseCsvImportOptions): UseCsvImportReturn;

export interface UseCsvUploadOptions {
  parseOptions?: any;
  onParsed?: (rows: any[]) => void;
  onError?: (err: Error) => void;
}

export interface DropzoneProps {
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnter: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
}

export interface UseCsvUploadReturn {
  handleFiles: (files: FileList | File[] | null | undefined) => Promise<any[]>;
  isParsing: boolean;
  error: Error | null;
  isDragging: boolean;
  dropzoneProps: DropzoneProps;
}

export interface UseCsvParseReturn {
  data: any[] | null;
  error: Error | null;
  isParsing: boolean;
}

export interface UseCsvDownloadReturn {
  downloadCsv: (data: any[], filename?: string, options?: any) => void;
}

export interface CsvDropZoneProps {
  accept?: string;
  multiple?: boolean;
  parseOptions?: any;
  onParsed?: (rows: any[]) => void;
  onError?: (err: Error) => void;
  className?: string;
  children?: React.ReactNode;
}

export function useCsvUpload(options?: UseCsvUploadOptions): UseCsvUploadReturn;
export function useCsvParse(
  text: string | null | undefined,
  options?: any
): UseCsvParseReturn;
export function useCsvDownload(): UseCsvDownloadReturn;

export const CsvDropZone: React.ForwardRefExoticComponent<
  CsvDropZoneProps & React.RefAttributes<HTMLDivElement>
>;

// ---------------------------------------------------------------------------
// Error re-exports (from jtcsv/browser)
// ---------------------------------------------------------------------------

export {
  ValidationError,
  ParsingError,
  SecurityError,
  FileSystemError,
  LimitError,
  ConfigurationError,
  ERROR_CODES,
} from 'jtcsv/browser';
