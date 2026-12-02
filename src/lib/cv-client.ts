import type {
  DetectedQuad,
  ErrorResponse,
  ExportedFrame,
  Homography,
  FinalResponse,
  FrameInput,
  ImageFormat,
  NormalizedRect,
  ProcessedResponse,
  Quad,
  RenderedResponse,
  Rotation,
  StageMessage,
  WorkerRequest,
  WorkerResponse,
} from '../cv/protocol.ts';

export type CvLoadState =
  | { readonly status: 'loading'; readonly phase: 'download' | 'initialize'; readonly fraction: number }
  | { readonly status: 'ready'; readonly opencvVersion: string }
  | { readonly status: 'error'; readonly message: string };

type Listener = (state: CvLoadState) => void;

/** Distributes Omit over a union, so each request keeps its own fields. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type RequestBody = DistributiveOmit<WorkerRequest, 'id'>;

/** Rejection carrying the worker's error code. */
export class CvError extends Error {
  readonly code: ErrorResponse['code'];
  readonly rejected: ErrorResponse['rejected'];
  constructor(response: ErrorResponse) {
    super(response.message);
    this.name = 'CvError';
    this.code = response.code;
    this.rejected = response.rejected;
  }
}

interface Pending {
  resolve: (response: FinalResponse) => void;
  reject: (error: Error) => void;
  onStage?: ((stage: StageMessage) => void) | undefined;
}

export interface RenderOptions {
  readonly source: 'result' | 'reference';
  readonly corners: Quad;
  readonly rotation: Rotation;
  readonly clahe: boolean;
  readonly autoLevels?: boolean;
  readonly format: ImageFormat;
  readonly quality?: number;
  readonly maxEdge?: number;
}

export interface RenderedImage {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/**
 * UI-side handle for the CV worker. Owns the single worker instance,
 * exposes its loading state, and turns requests into promises.
 */
export class CvClient {
  private readonly worker: Worker;
  private readonly listeners = new Set<Listener>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private current: CvLoadState = { status: 'loading', phase: 'download', fraction: 0 };

  constructor() {
    this.worker = new Worker(new URL('../workers/cv.worker.ts', import.meta.url), { type: 'module' });
    this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      this.onMessage(event.data);
    });
    this.worker.addEventListener('error', (event) => {
      const message = event.message || 'The image worker failed to start.';
      this.setState({ status: 'error', message });
      for (const p of this.pending.values()) p.reject(new Error(message));
      this.pending.clear();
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

  /** Stage 1 on a preview frame. The bitmap is transferred (unusable afterwards). */
  async detect(frame: FrameInput): Promise<DetectedQuad | null> {
    const r = await this.call({ type: 'detect', frame }, transferOf(frame));
    return r.type === 'detected' ? r.quad : unexpected(r);
  }

  /** Makes this preview frame the live-tracking reference; returns its feature count. */
  async trackStart(frame: FrameInput): Promise<number> {
    const r = await this.call({ type: 'track-start', frame }, transferOf(frame));
    return r.type === 'track-started' ? r.features : unexpected(r);
  }

  /** Reference → current homography (normalized), or null if the print wasn't found. */
  async track(frame: FrameInput): Promise<Homography | null> {
    const r = await this.call({ type: 'track', frame }, transferOf(frame));
    return r.type === 'tracked' ? r.homography : unexpected(r);
  }

  async trackStop(): Promise<void> {
    await this.call({ type: 'track-stop' });
  }

  /** Stores a capture frame; returns the new frame count and the frame's sharpness. */
  async addFrame(frame: FrameInput): Promise<{ count: number; sharpness: number }> {
    const r = await this.call({ type: 'add-frame', frame }, transferOf(frame));
    return r.type === 'frames' ? { count: r.count, sharpness: r.sharpness ?? 0 } : unexpected(r);
  }

  async undoFrame(): Promise<number> {
    const r = await this.call({ type: 'undo-frame' });
    return r.type === 'frames' ? r.count : unexpected(r);
  }

  async reset(): Promise<void> {
    await this.call({ type: 'reset' });
  }

  async process(
    options: { workingMaxEdge?: number; region?: NormalizedRect; onStage?: (stage: StageMessage) => void } = {},
  ): Promise<ProcessedResponse> {
    const body = {
      type: 'process' as const,
      ...(options.workingMaxEdge === undefined ? {} : { workingMaxEdge: options.workingMaxEdge }),
      ...(options.region === undefined ? {} : { region: options.region }),
    };
    const r = await this.call(body, [], options.onStage);
    return r.type === 'processed' ? r : unexpected(r);
  }

  /** Re-caches a stored scan in the worker. Bitmaps are transferred. */
  async loadResult(blended: FrameInput, reference: FrameInput): Promise<{ width: number; height: number }> {
    const r = await this.call({ type: 'load-result', blended, reference }, [...transferOf(blended), ...transferOf(reference)]);
    return r.type === 'loaded' ? { width: r.width, height: r.height } : unexpected(r);
  }

  /** Debug: the stored capture frames as full-resolution JPEGs (empty if gone). */
  async exportFrames(): Promise<readonly ExportedFrame[]> {
    const r = await this.call({ type: 'export-frames' });
    return r.type === 'exported-frames' ? r.frames : unexpected(r);
  }

  async render(options: RenderOptions): Promise<RenderedImage> {
    const r = await this.call({ type: 'render', ...options });
    if (r.type !== 'rendered') return unexpected(r);
    return { blob: r.blob ?? (await encodeOnMainThread(r)), width: r.width, height: r.height };
  }

  private call(body: RequestBody, transfer: Transferable[] = [], onStage?: (stage: StageMessage) => void): Promise<FinalResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onStage });
      const request: WorkerRequest = { ...body, id };
      this.worker.postMessage(request, transfer);
    });
  }

  private onMessage(message: WorkerResponse): void {
    switch (message.type) {
      case 'load-progress':
        this.setState({
          status: 'loading',
          phase: message.phase,
          fraction: message.total > 0 ? message.loaded / message.total : 0,
        });
        return;
      case 'ready':
        this.setState({ status: 'ready', opencvVersion: message.opencvVersion });
        return;
      case 'load-error':
        this.setState({ status: 'error', message: message.message });
        for (const p of this.pending.values()) p.reject(new Error(message.message));
        this.pending.clear();
        return;
      case 'stage':
        this.pending.get(message.id)?.onStage?.(message);
        return;
      default: {
        const p = this.pending.get(message.id);
        if (!p) return;
        this.pending.delete(message.id);
        if (message.type === 'error') p.reject(new CvError(message));
        else p.resolve(message);
      }
    }
  }

  private setState(state: CvLoadState): void {
    this.current = state;
    for (const listener of this.listeners) listener(state);
  }
}

function transferOf(frame: FrameInput): Transferable[] {
  return 'data' in frame ? [frame.data] : [frame];
}

function unexpected(response: FinalResponse): never {
  throw new Error(`Unexpected worker response: ${response.type}`);
}

/** Fallback when the worker has no OffscreenCanvas.convertToBlob (older Safari). */
async function encodeOnMainThread(r: RenderedResponse): Promise<Blob> {
  if (!r.pixels) throw new Error('Rendered response has neither blob nor pixels');
  const canvas = document.createElement('canvas');
  canvas.width = r.width;
  canvas.height = r.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(r.pixels), r.width, r.height), 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Image encoding failed'));
      },
      r.format,
      r.format === 'image/jpeg' ? (r.quality ?? 0.92) : undefined,
    );
  });
}

let instance: CvClient | undefined;

/** Lazily creates the shared worker client. */
export function getCvClient(): CvClient {
  instance ??= new CvClient();
  return instance;
}
