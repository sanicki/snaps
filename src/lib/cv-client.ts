import type { WorkerRequest, WorkerResponse } from '../cv/protocol.ts';

export type CvLoadState =
  | { readonly status: 'loading'; readonly phase: 'download' | 'initialize'; readonly fraction: number }
  | { readonly status: 'ready'; readonly opencvVersion: string }
  | { readonly status: 'error'; readonly message: string };

type Listener = (state: CvLoadState) => void;

/**
 * UI-side handle for the CV worker. Owns the single worker instance and
 * exposes its loading state to components.
 */
export class CvClient {
  private readonly worker: Worker;
  private readonly listeners = new Set<Listener>();
  private current: CvLoadState = { status: 'loading', phase: 'download', fraction: 0 };

  constructor() {
    this.worker = new Worker(new URL('../workers/cv.worker.ts', import.meta.url), { type: 'module' });
    this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      this.onMessage(event.data);
    });
    this.worker.addEventListener('error', (event) => {
      this.setState({ status: 'error', message: event.message || 'The image worker failed to start.' });
    });
  }

  get state(): CvLoadState {
    return this.current;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.current);
    return () => this.listeners.delete(listener);
  }

  send(message: WorkerRequest): void {
    this.worker.postMessage(message);
  }

  private onMessage(message: WorkerResponse): void {
    switch (message.type) {
      case 'load-progress':
        this.setState({
          status: 'loading',
          phase: message.phase,
          fraction: message.total > 0 ? message.loaded / message.total : 0,
        });
        break;
      case 'ready':
        this.setState({ status: 'ready', opencvVersion: message.opencvVersion });
        break;
      case 'load-error':
        this.setState({ status: 'error', message: message.message });
        break;
      case 'pong':
        break;
    }
  }

  private setState(state: CvLoadState): void {
    this.current = state;
    for (const listener of this.listeners) listener(state);
  }
}

let instance: CvClient | undefined;

/** Lazily creates the shared worker client. */
export function getCvClient(): CvClient {
  instance ??= new CvClient();
  return instance;
}
