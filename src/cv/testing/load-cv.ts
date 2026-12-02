import { createRequire } from 'node:module';
import { whenRuntimeReady } from '../runtime.ts';
import type { OpenCV } from '../types.ts';

let instance: Promise<OpenCV> | undefined;

/** Loads OpenCV.js once per test file in Node (the same build the worker uses). */
export function loadCv(): Promise<OpenCV> {
  instance ??= whenRuntimeReady(createRequire(import.meta.url)('@techstark/opencv-js') as OpenCV);
  return instance;
}
