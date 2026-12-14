/**
 * OCR runner: Tesseract.js in a Web Worker, fully on-device (spec §3).
 *
 * The worker script, WASM core and language data are all bundled under
 * /ocr/ (public/) so nothing is fetched from a CDN at runtime.
 *
 * tesseract.js's browser worker is spawned via `importScripts(workerPath)`
 * inside a blob worker, whose base URL is `blob:`; relative asset paths would
 * resolve against that. We pass absolute same-origin URLs instead.
 */
import Tesseract, { createWorker } from 'tesseract.js';
import type { OcrOutcome, OcrProgress } from '../lib/types';

export interface OcrRunOptions {
  onProgress?: (p: OcrProgress) => void;
  /** Abort signal; the worker is terminated when aborted. */
  signal?: AbortSignal;
}

const OCR_BASE = `${import.meta.env.BASE_URL}ocr`.replace(/\/+/g, '/');

export function ocrAssetUrl(path: string): string {
  return `${OCR_BASE}/${path}`;
}

/**
 * Run OCR over an image (Blob, File, data URL, canvas, …).
 * Returns { ok, text } or a friendly failure outcome; never throws for
 * expected failures (bad image, no text).
 */
export async function runOcr(image: Blob | File | string, options: OcrRunOptions = {}): Promise<OcrOutcome> {
  const { onProgress, signal } = options;

  if (signal?.aborted) {
    return { kind: 'error', message: 'OCR was cancelled.' };
  }

  let worker: Tesseract.Worker | null = null;
  const abortHandler = () => {
    void worker?.terminate();
  };
  signal?.addEventListener('abort', abortHandler);

  try {
    worker = await createWorker('eng', 1, {
      workerPath: ocrAssetUrl('worker.min.js'),
      corePath: ocrAssetUrl('core'),
      langPath: ocrAssetUrl(''),
      gzip: true,
      cacheMethod: 'none',
      logger: (m) => {
        if (onProgress && typeof m.progress === 'number') {
          onProgress({ status: m.status, progress: m.progress });
        }
      },
    });

    const { data } = await worker.recognize(image);
    const text = (data.text ?? '').trim();

    if (text.length === 0) {
      return { kind: 'no-text', message: 'No readable text was found in this image.' };
    }
    return { kind: 'ok', text };
  } catch (err) {
    if (signal?.aborted) {
      return { kind: 'error', message: 'OCR was cancelled.' };
    }
    const message = err instanceof Error ? err.message : String(err);
    return { kind: 'error', message: `OCR failed: ${message}` };
  } finally {
    signal?.removeEventListener('abort', abortHandler);
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // worker may already be terminated by abort
      }
    }
  }
}