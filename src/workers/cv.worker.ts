/// <reference lib="webworker" />
/**
 * Thin message router for OpenCV work. Algorithms live in src/cv/ as pure
 * functions; this file loads the runtime, keeps per-scan state (captured
 * frames and the cached blend) and dispatches messages. Messages that
 * arrive before OpenCV is ready are queued and handled in order.
 */
import { detectQuad } from '../cv/detect.ts';
import { heapBytes } from '../cv/image.ts';
import { NotEnoughFramesError, processCapture } from '../cv/pipeline.ts';
import {
  DEFAULT_WORKING_MAX_EDGE,
  MAX_WORKING_MAX_EDGE,
  type ErrorCode,
  type FrameInput,
  type RenderRequest,
  type WorkerRequest,
  type WorkerResponse,
} from '../cv/protocol.ts';
import { liveObjectCount, release, Scope, withScope } from '../cv/scope.ts';
import { regionForQuad } from '../cv/roi.ts';
import type { Quad } from '../cv/geometry.ts';
import { sharpness } from '../cv/sharpness.ts';
import { startTracking, track, type TrackReference } from '../cv/track.ts';
import type { Mat, OpenCV } from '../cv/types.ts';
import { unwarp } from '../cv/unwarp.ts';
import { canEncodeInWorker, copyPixels, encodeInWorker } from './encode.ts';
import { FrameStore, frameToMat, isRawImage } from './frames.ts';
import { loadOpenCV } from './load-opencv.ts';

declare const self: DedicatedWorkerGlobalScope;

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

/** Result of the last `process`, kept for Stage 5 re-runs. */
interface CachedResult {
  readonly blended: Mat;
  readonly reference: Mat;
}

const frames = new FrameStore();
let cached: CachedResult | undefined;
/** Live-tracking reference and the scope that owns its OpenCV objects. */
let tracking: { readonly scope: Scope; readonly reference: TrackReference } | undefined;

function stopTracking(): void {
  tracking?.scope.dispose();
  tracking = undefined;
}
let cv: OpenCV | undefined;
const pending: WorkerRequest[] = [];
// Requests are handled strictly in order, so a render never races a process.
let queue: Promise<void> = Promise.resolve();

function dropCached(): void {
  if (!cached) return;
  release(cached.blended);
  release(cached.reference);
  cached = undefined;
}

function closeFrame(frame: FrameInput): void {
  if (!isRawImage(frame)) frame.close();
}

function fail(id: number, code: ErrorCode, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const rejected = error instanceof NotEnoughFramesError ? error.rejected : undefined;
  post(rejected ? { type: 'error', id, code, message, rejected } : { type: 'error', id, code, message });
}

async function handle(message: WorkerRequest, cvx: OpenCV): Promise<void> {
  switch (message.type) {
    case 'ping':
      post({ type: 'pong', id: message.id });
      return;

    case 'detect': {
      try {
        const quad = withScope((s) => detectQuad(cvx, frameToMat(cvx, message.frame, 640, s)));
        post({ type: 'detected', id: message.id, quad: quad ?? null });
      } finally {
        closeFrame(message.frame);
      }
      return;
    }

    case 'track-start': {
      stopTracking();
      try {
        const scope = new Scope();
        try {
          const reference = withScope((t) => startTracking(cvx, frameToMat(cvx, message.frame, 640, t), scope));
          tracking = { scope, reference };
          post({ type: 'track-started', id: message.id, features: reference.features.keypoints.size() });
        } catch (error) {
          scope.dispose();
          throw error;
        }
      } finally {
        closeFrame(message.frame);
      }
      return;
    }

    case 'track': {
      try {
        const ref = tracking?.reference;
        const result = ref ? withScope((t) => track(cvx, ref, frameToMat(cvx, message.frame, 640, t))) : undefined;
        post({ type: 'tracked', id: message.id, homography: result?.homography ?? null, inliers: result?.inliers ?? 0 });
      } finally {
        closeFrame(message.frame);
      }
      return;
    }

    case 'track-stop':
      stopTracking();
      post({ type: 'track-stopped', id: message.id });
      return;

    case 'add-frame': {
      // A new frame invalidates any previous result.
      dropCached();
      // Score it for the motion-blur check (on a 1200 px copy; the frame is kept as is).
      const score = withScope((t) => sharpness(cvx, frameToMat(cvx, message.frame, 1200, t)));
      post({ type: 'frames', id: message.id, count: frames.add(message.frame), sharpness: score });
      return;
    }

    case 'undo-frame':
      dropCached();
      post({ type: 'frames', id: message.id, count: frames.undo() });
      return;

    case 'reset':
      dropCached();
      stopTracking();
      frames.clear();
      post({ type: 'frames', id: message.id, count: 0 });
      return;

    case 'process': {
      if (frames.count === 0) {
        fail(message.id, 'no-frames', new Error('No frames have been captured.'));
        return;
      }
      dropCached();
      const edge = Math.min(MAX_WORKING_MAX_EDGE, Math.max(400, message.workingMaxEdge ?? DEFAULT_WORKING_MAX_EDGE));
      const started = performance.now();
      // The print's region, found on frame 1's own photo: the preview's outline
      // can't be mapped when the photo's shape differs from the preview's
      // (Android takePhoto is 3:4 while the video is 9:16). The preview's
      // outline is only the fallback.
      const first = frames.all()[0];
      const detected = first
        ? withScope((t) => detectQuad(cvx, frameToMat(cvx, first, 1000, t), { minAreaFraction: 0.04 }))
        : undefined;
      const wanted = detected ? regionForQuad(detected.corners) : message.region;
      const { source, region, width, height } = frames.source(cvx, edge, wanted);
      const outline = detected?.corners.map((p) => ({ x: p.x * width, y: p.y * height })) as Quad | undefined;
      const result = processCapture(cvx, source, {
        ...(region ? { region } : {}),
        ...(outline ? { outline } : {}),
        onProgress: (p) => {
          post({ type: 'stage', id: message.id, ...p });
        },
      });
      cached = { blended: result.blended, reference: result.reference };
      const durationMs = Math.round(performance.now() - started);
      console.info(
        `[cv] processed ${String(result.accepted.length)}/${String(frames.count)} frames at ` +
          `${String(result.width)}x${String(result.height)} in ${String(durationMs)} ms; ` +
          `peak WASM heap ${(result.peakHeapBytes / 2 ** 20).toFixed(0)} MiB`,
      );
      post({
        type: 'processed',
        id: message.id,
        width: result.width,
        height: result.height,
        accepted: result.accepted,
        rejected: result.rejected,
        corners: result.corners,
        cornersDetected: result.cornersDetected,
        peakHeapBytes: result.peakHeapBytes,
        liveObjects: liveObjectCount(),
        durationMs,
      });
      return;
    }

    case 'load-result': {
      dropCached();
      try {
        const loaded = withScope((s) => {
          // Stored at working resolution: load without rescaling.
          const blended = frameToMat(cvx, message.blended, Number.MAX_SAFE_INTEGER, s);
          let reference = frameToMat(cvx, message.reference, Number.MAX_SAFE_INTEGER, s);
          if (reference.cols !== blended.cols || reference.rows !== blended.rows) {
            const resized = s.track(new cvx.Mat());
            cvx.resize(reference, resized, new cvx.Size(blended.cols, blended.rows), 0, 0, cvx.INTER_AREA);
            s.free(reference);
            reference = resized;
          }
          return { blended: s.keep(blended), reference: s.keep(reference) };
        });
        cached = loaded;
        post({ type: 'loaded', id: message.id, width: loaded.blended.cols, height: loaded.blended.rows });
      } finally {
        closeFrame(message.blended);
        closeFrame(message.reference);
      }
      return;
    }

    case 'render':
      await render(message, cvx);
      return;

    case 'export-frames': {
      const out = [];
      for (const frame of frames.all()) {
        const canvas = new OffscreenCanvas(frame.width, frame.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D OffscreenCanvas is unavailable');
        if (isRawImage(frame)) ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
        else ctx.drawImage(frame, 0, 0);
        out.push({ width: frame.width, height: frame.height, jpeg: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 }) });
      }
      post({ type: 'exported-frames', id: message.id, frames: out });
      return;
    }
  }
}

async function render(message: RenderRequest, cvx: OpenCV): Promise<void> {
  if (!cached) {
    fail(message.id, 'no-result', new Error('Nothing has been processed yet.'));
    return;
  }
  const source = message.source === 'result' ? cached.blended : cached.reference;
  // Copy the pixels out and free every Mat before awaiting the encoder.
  const { pixels, width, height } = withScope((s) => {
    const base = { corners: message.corners, rotation: message.rotation, clahe: message.clahe, autoLevels: message.autoLevels ?? false };
    const options = message.maxEdge === undefined ? base : { ...base, maxEdge: message.maxEdge };
    const out = unwarp(cvx, source, options, s);
    return { pixels: copyPixels(out), width: out.cols, height: out.rows };
  });
  const base = { type: 'rendered', id: message.id, width, height, format: message.format } as const;
  const quality = message.quality === undefined ? {} : { quality: message.quality };
  if (canEncodeInWorker()) {
    const blob = await encodeInWorker(pixels, width, height, message.format, message.quality);
    post({ ...base, ...quality, blob });
  } else {
    // Fallback: the main thread encodes with a regular canvas.
    post({ ...base, ...quality, pixels: pixels.buffer }, [pixels.buffer]);
  }
}

function enqueue(message: WorkerRequest, cvx: OpenCV): void {
  queue = queue.then(async () => {
    try {
      await handle(message, cvx);
    } catch (error) {
      const code: ErrorCode = error instanceof NotEnoughFramesError ? 'not-enough-frames' : 'failed';
      fail(message.id, code, error);
    }
  });
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  if (cv) enqueue(event.data, cv);
  else pending.push(event.data);
});

loadOpenCV((phase, loaded, total) => {
  post({ type: 'load-progress', phase, loaded, total });
})
  .then((loaded) => {
    cv = loaded;
    const version = /Version control:\s*(\S+)/.exec(loaded.getBuildInformation() as string)?.[1];
    post({ type: 'ready', opencvVersion: version ?? 'unknown' });
    console.info(`[cv] OpenCV ready; WASM heap ${(heapBytes(loaded) / 2 ** 20).toFixed(0)} MiB`);
    for (const message of pending.splice(0)) enqueue(message, loaded);
  })
  .catch((error: unknown) => {
    post({ type: 'load-error', message: error instanceof Error ? error.message : String(error) });
  });
