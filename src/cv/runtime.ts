import type { OpenCV } from './types.ts';

/**
 * Resolves once the OpenCV WASM runtime has finished initializing.
 *
 * The Emscripten module object exposes a `then` method, but awaiting it
 * directly can recurse forever because it resolves to itself (a thenable).
 * `onRuntimeInitialized` is the reliable signal; `cv.Mat` being present
 * means initialization already happened.
 */
export function whenRuntimeReady(cv: OpenCV): Promise<OpenCV> {
  return new Promise((resolve) => {
    const ready = (): void => {
      resolve(stripThen(cv));
    };
    if (typeof (cv as Partial<OpenCV>).Mat === 'function') {
      ready();
      return;
    }
    (cv as unknown as { onRuntimeInitialized: () => void }).onRuntimeInitialized = ready;
  });
}

/** Removes the self-resolving `then` so the module can pass through promises. */
function stripThen(cv: OpenCV): OpenCV {
  const mutable = cv as unknown as { then?: unknown };
  if (typeof mutable.then === 'function') delete mutable.then;
  return cv;
}
