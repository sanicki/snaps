import opencvUrl from '@techstark/opencv-js/dist/opencv.js?url';
import type { LoadPhase } from '../cv/protocol.ts';
import { whenRuntimeReady } from '../cv/runtime.ts';
import type { OpenCV } from '../cv/types.ts';

export type ProgressHandler = (phase: LoadPhase, loaded: number, total: number) => void;

/**
 * Downloads and initializes OpenCV.js inside the worker.
 *
 * The bundle is ~10 MB, so it is fetched as a plain asset with a streaming
 * reader to report real byte progress, then evaluated with a CommonJS shim
 * (the file is a UMD bundle, which can't be loaded with `import` in a module
 * worker, and `importScripts` is unavailable there). The service worker
 * precaches the asset, so this also works offline.
 */
export async function loadOpenCV(onProgress: ProgressHandler): Promise<OpenCV> {
  const total = __OPENCV_BYTES__;
  const response = await fetch(opencvUrl);
  if (!response.ok) throw new Error(`OpenCV download failed: HTTP ${String(response.status)}`);
  const source = await readText(response, (loaded) => {
    onProgress('download', Math.min(loaded, total), total);
  });

  onProgress('initialize', 0, total);
  const module = { exports: {} as unknown };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the trusted, same-origin OpenCV bundle
  const factory = new Function('module', 'exports', 'define', source) as (
    m: typeof module,
    e: unknown,
    d: undefined,
  ) => void;
  factory(module, module.exports, undefined);
  return whenRuntimeReady(module.exports as OpenCV);
}

/** Reads a response body as text, reporting decoded byte counts. */
async function readText(response: Response, onBytes: (loaded: number) => void): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    parts.push(decoder.decode(value, { stream: true }));
    onBytes(loaded);
  }
  parts.push(decoder.decode());
  return parts.join('');
}
