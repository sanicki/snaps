/**
 * Typed message protocol between the UI thread and cv.worker.ts.
 * Every message is a discriminated union on `type`. Requests that expect a
 * reply carry an `id` that the matching response echoes.
 */

/** Messages the UI sends to the worker. */
export interface PingRequest {
  readonly type: 'ping';
  readonly id: number;
}

export type WorkerRequest = PingRequest;

/** Loading phases of the OpenCV runtime. */
export type LoadPhase = 'download' | 'initialize';

/** Messages the worker sends to the UI. */
export type WorkerResponse =
  | {
      readonly type: 'load-progress';
      readonly phase: LoadPhase;
      /** Bytes received so far (download) or 0 (initialize). */
      readonly loaded: number;
      /** Expected uncompressed bundle size in bytes. */
      readonly total: number;
    }
  | { readonly type: 'ready'; readonly opencvVersion: string }
  | { readonly type: 'load-error'; readonly message: string }
  | { readonly type: 'pong'; readonly id: number };
