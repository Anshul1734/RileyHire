import { extname } from 'node:path';

export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md'] as const;

export class UnsupportedDocumentError extends Error {}

/** Extracts clean text from an uploaded file. PDFs and DOCX are parsed; text formats pass through. */
export async function extractText(data: Buffer, filename: string): Promise<string> {
  const ext = extname(filename).toLowerCase();
  switch (ext) {
    case '.pdf': {
      const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text } = await pdfText(pdf, { mergePages: false });
      return (Array.isArray(text) ? text : [text]).join('\n\n');
    }
    case '.docx': {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer: data });
      return value;
    }
    case '.txt':
    case '.md':
    case '':
      return data.toString('utf8');
    default:
      throw new UnsupportedDocumentError(`Unsupported file type "${ext}". Use PDF, DOCX, TXT or MD.`);
  }
}

/** Cheap magic-byte check so a renamed binary is rejected before it reaches a parser. */
export function looksLike(data: Buffer, filename: string): boolean {
  const ext = extname(filename).toLowerCase();
  if (ext === '.pdf') return data.subarray(0, 5).toString('latin1') === '%PDF-';
  if (ext === '.docx') return data[0] === 0x50 && data[1] === 0x4b; // zip container
  if (ext === '.txt' || ext === '.md') return !data.subarray(0, 4096).includes(0);
  return false;
}
