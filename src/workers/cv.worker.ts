/// <reference lib="webworker" />
/**
 * Thin message router for OpenCV work. Algorithms live in src/cv/ as pure
 * functions; this file only loads the runtime and dispatches messages.
 * Messages that arrive before OpenCV is ready are queued, then handled in
 * order once initialization finishes.
 */
import type { WorkerRequest, WorkerResponse } from '../cv/protocol.ts';
import type { OpenCV } from '../cv/types.ts';
import { loadOpenCV } from './load-opencv.ts';

declare const self: DedicatedWorkerGlobalScope;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

const pending: WorkerRequest[] = [];
let cv: OpenCV | undefined;

// `ping` is the only request until the pipeline lands (milestone 3); this
// becomes a switch over `message.type` once the union has more members.
function handle(message: WorkerRequest, _cv: OpenCV): void {
  post({ type: 'pong', id: message.id });
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  if (cv) handle(event.data, cv);
  else pending.push(event.data);
});

loadOpenCV((phase, loaded, total) => {
  post({ type: 'load-progress', phase, loaded, total });
})
  .then((loaded) => {
    cv = loaded;
    const version = /Version control:\s*(\S+)/.exec(loaded.getBuildInformation() as string)?.[1];
    post({ type: 'ready', opencvVersion: version ?? 'unknown' });
    for (const message of pending.splice(0)) handle(message, loaded);
  })
  .catch((error: unknown) => {
    post({ type: 'load-error', message: error instanceof Error ? error.message : String(error) });
  });
