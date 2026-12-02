/**
 * Drives the Capture view: camera lifecycle, the live detection loop
 * (at most one preview frame in flight; frames are dropped while the worker
 * is busy), auto and manual capture, undo, and processing.
 *
 * Kept free of Preact so the view only renders `state`.
 */
import {
  cameraErrorMessage,
  cameraPermissionGranted,
  cameraSupported,
  listCameras,
  openCamera,
  stopStream,
} from '../camera/camera.ts';
import { pickDefaultCamera, rearCameras, type CameraInfo } from '../camera/devices.ts';
import { FrameGrabber, PreviewGrabber } from '../camera/grab.ts';
import type { Point, Quad } from '../cv/geometry.ts';
import { DEFAULT_WORKING_MAX_EDGE, MAX_WORKING_MAX_EDGE, type PipelineStage, type StageMessage } from '../cv/protocol.ts';
import { CvError, getCvClient } from '../lib/cv-client.ts';
import { adoptProcessed } from '../state/session.ts';
import { announce, announceThrottled, cancelThrottled } from '../ui/announcer.ts';
import {
  canFinish,
  instruction,
  isComplete,
  isOnTarget,
  reticleOffset,
  shouldAutoCapture,
  targetFor,
  TOTAL_FRAMES,
} from './guidance.ts';
import { QuadSmoother, quadCenter, StabilityTracker } from './smoothing.ts';

export type CameraStatus = 'idle' | 'starting' | 'live' | 'error' | 'unsupported';

export interface ProcessingState {
  readonly label: string;
  /** 0..1 */
  readonly fraction: number;
}

export interface CaptureState {
  readonly camera: CameraStatus;
  readonly error: string | undefined;
  readonly cameras: readonly CameraInfo[];
  readonly deviceId: string | undefined;
  /** Smoothed detection, normalized to the video frame. */
  readonly quad: Quad | undefined;
  readonly stable: boolean;
  readonly framesCaptured: number;
  readonly reticle: Point | undefined;
  readonly onTarget: boolean;
  readonly autoCapture: boolean;
  /** Longest edge of the working resolution used for processing. */
  readonly workingEdge: number;
  readonly capturing: boolean;
  readonly processing: ProcessingState | undefined;
  readonly instruction: string;
  readonly debug: {
    readonly stream: string;
    readonly lastCapture: string;
    readonly detectFps: number;
  };
}

const LENS_KEY = 'camera-device-id';
const AUTO_KEY = 'auto-capture';
const EDGE_KEY = 'working-edge';

export const WORKING_EDGES = [DEFAULT_WORKING_MAX_EDGE, MAX_WORKING_MAX_EDGE] as const;

function storedWorkingEdge(): number {
  const v = Number(storageGet(EDGE_KEY));
  return (WORKING_EDGES as readonly number[]).includes(v) ? v : DEFAULT_WORKING_MAX_EDGE;
}
const DETECT_INTERVAL_MS = 60; // ≤ ~16 detections per second

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Per-device convenience only.
  }
}

const STAGE_LABELS: Record<PipelineStage, (frame: number, frames: number) => string> = {
  reference: () => 'Preparing frame 1',
  align: (f, n) => `Aligning frame ${String(f + 1)} of ${String(n)}`,
  normalize: (f, n) => `Matching exposure of frame ${String(f + 1)} of ${String(n)}`,
  blend: (f, n) => `Removing glare with frame ${String(f + 1)} of ${String(n)}`,
  finish: () => 'Finishing',
};

/** Fraction of the work done when a stage starts. */
function stageFraction(m: StageMessage): number {
  if (m.stage === 'reference') return 0.02;
  if (m.stage === 'finish') return 0.97;
  const perFrame = 0.92 / Math.max(1, m.frames - 1);
  const within = { align: 0, normalize: 0.6, blend: 0.8 }[m.stage];
  return 0.05 + perFrame * (m.frame - 1 + within);
}

type Listener = (state: CaptureState) => void;

export class CaptureController {
  private readonly listeners = new Set<Listener>();
  private readonly smoother = new QuadSmoother();
  private readonly stability = new StabilityTracker();
  private readonly grabber = new FrameGrabber();
  private readonly preview = new PreviewGrabber();
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private detecting = false;
  private detectTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private referenceCenter: Point | undefined;
  private lastCaptureAt = 0;
  private detectTimes: number[] = [];
  private lastQuadPresent = false;
  private lastTargetKey = '';

  state: CaptureState = {
    camera: 'idle',
    error: undefined,
    cameras: [],
    deviceId: undefined,
    quad: undefined,
    stable: false,
    framesCaptured: 0,
    reticle: undefined,
    onTarget: false,
    autoCapture: storageGet(AUTO_KEY) !== 'off',
    workingEdge: storedWorkingEdge(),
    capturing: false,
    processing: undefined,
    instruction: 'Start the camera to scan a photo.',
    debug: { stream: '–', lastCapture: '–', detectFps: 0 },
  };

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<CaptureState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  /** Connects the video element; starts the camera if permission was granted before. */
  async attach(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    if (!cameraSupported()) {
      this.set({ camera: 'unsupported', error: 'This browser cannot use the camera.' });
      return;
    }
    // A previous scan may have left frames in the worker.
    await getCvClient().reset();
    if (await cameraPermissionGranted()) await this.start();
  }

  /** Opens the camera (the remembered or main rear lens). */
  async start(deviceId?: string): Promise<void> {
    if (!this.video || this.disposed) return;
    this.set({ camera: 'starting', error: undefined });
    stopStream(this.stream);
    try {
      const preferred = deviceId ?? storageGet(LENS_KEY) ?? undefined;
      let stream: MediaStream;
      try {
        stream = await openCamera(preferred);
      } catch (error) {
        // A remembered lens may no longer exist; retry with the default.
        if (!preferred || deviceId) throw error;
        stream = await openCamera();
      }
      if (this.isDisposed()) {
        stopStream(stream);
        return;
      }
      // Labels are only available now that permission is granted.
      const all = await listCameras();
      const rear = rearCameras(all);
      const track = stream.getVideoTracks()[0];
      const current = track?.getSettings().deviceId;
      const best = pickDefaultCamera(rear, { remembered: preferred ?? null, current: current ?? null });
      if (!deviceId && best && current && best.deviceId !== current) {
        // The browser's environment camera isn't the main lens (e.g. iOS
        // picked a virtual multi-lens camera): switch to the main one.
        stopStream(stream);
        stream = await openCamera(best.deviceId);
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play().catch(() => undefined);
      const settings = stream.getVideoTracks()[0]?.getSettings();
      this.set({
        camera: 'live',
        cameras: rear,
        deviceId: settings?.deviceId,
        debug: {
          ...this.state.debug,
          stream: settings
            ? `${String(settings.width ?? '?')}×${String(settings.height ?? '?')} at ${String(Math.round(settings.frameRate ?? 0))} fps`
            : '–',
        },
      });
      this.updateInstruction();
      this.startDetection();
    } catch (error) {
      this.set({ camera: 'error', error: cameraErrorMessage(error) });
    }
  }

  async selectLens(deviceId: string): Promise<void> {
    if (this.state.framesCaptured > 0) return; // Lenses can't be mixed within one scan.
    storageSet(LENS_KEY, deviceId);
    this.smoother.reset();
    this.stability.reset();
    await this.start(deviceId);
  }

  setWorkingEdge(edge: number): void {
    if (!(WORKING_EDGES as readonly number[]).includes(edge)) return;
    storageSet(EDGE_KEY, String(edge));
    this.set({ workingEdge: edge });
  }

  setAutoCapture(enabled: boolean): void {
    storageSet(AUTO_KEY, enabled ? 'on' : 'off');
    this.set({ autoCapture: enabled });
    announce(enabled ? 'Auto-capture on' : 'Auto-capture off');
  }

  // ---- Live detection ----

  // Methods rather than field reads: these flags change across awaits,
  // which TypeScript's narrowing doesn't see.
  private isDisposed(): boolean {
    return this.disposed;
  }

  private isDetecting(): boolean {
    return this.detecting && !this.disposed;
  }

  private startDetection(): void {
    if (this.detecting) return;
    this.detecting = true;
    void this.detectLoop();
  }

  private stopDetection(): void {
    this.detecting = false;
    if (this.detectTimer) clearTimeout(this.detectTimer);
    this.detectTimer = undefined;
  }

  /** One detection at a time; the next starts only after the previous answer. */
  private async detectLoop(): Promise<void> {
    while (this.isDetecting()) {
      const started = performance.now();
      if (this.video && !this.state.capturing) {
        try {
          const bitmap = await this.preview.grab(this.video);
          if (bitmap && this.isDetecting()) {
            const result = await getCvClient().detect(bitmap);
            if (this.isDetecting()) this.onDetection(result?.corners);
          } else bitmap?.close();
        } catch {
          // The worker may still be loading; keep trying.
        }
      }
      const wait = Math.max(0, DETECT_INTERVAL_MS - (performance.now() - started));
      await new Promise<void>((resolve) => {
        this.detectTimer = setTimeout(resolve, wait);
      });
    }
  }

  private onDetection(corners: Quad | undefined): void {
    const now = performance.now();
    this.detectTimes.push(now);
    while ((this.detectTimes[0] ?? Infinity) < now - 1000) this.detectTimes.shift();

    const quad = this.smoother.update(corners);
    const stable = this.stability.update(quad, now);
    const reticle = quad && this.referenceCenter ? reticleOffset(this.referenceCenter, quadCenter(quad)) : undefined;
    const target = targetFor(this.state.framesCaptured);
    const onTarget = Boolean(target && reticle && isOnTarget(reticle, target));

    if (Boolean(quad) !== this.lastQuadPresent) {
      this.lastQuadPresent = Boolean(quad);
      if (quad) announce('Photo detected');
    }
    if (onTarget && this.lastTargetKey !== `on:${String(this.state.framesCaptured)}`) {
      this.lastTargetKey = `on:${String(this.state.framesCaptured)}`;
      announce(`On target ${String(this.state.framesCaptured)} of 4`);
    }

    this.set({
      quad,
      stable,
      reticle,
      onTarget,
      debug: { ...this.state.debug, detectFps: this.detectTimes.length },
    });
    this.updateInstruction();

    if (
      shouldAutoCapture({
        enabled: this.state.autoCapture,
        framesCaptured: this.state.framesCaptured,
        hasQuad: Boolean(quad),
        stable,
        reticle,
        busy: this.state.capturing || this.state.processing !== undefined,
        now,
        lastCaptureAt: this.lastCaptureAt,
      })
    ) {
      void this.capture();
    }
  }

  private updateInstruction(): void {
    const text =
      this.state.camera === 'live'
        ? instruction({
            framesCaptured: this.state.framesCaptured,
            hasQuad: Boolean(this.state.quad),
            stable: this.state.stable,
            reticle: this.state.reticle,
          })
        : this.state.instruction;
    if (text !== this.state.instruction) this.set({ instruction: text });
  }

  // ---- Capture ----

  /** Captures one frame (auto or from the capture button). */
  async capture(): Promise<void> {
    const video = this.video;
    if (!video || this.state.capturing || this.state.processing || this.state.camera !== 'live') return;
    if (isComplete(this.state.framesCaptured)) return;
    this.set({ capturing: true });
    try {
      const frame = await this.grabber.grab(video, this.stream?.getVideoTracks()[0]);
      const count = await getCvClient().addFrame(frame.bitmap);
      if (count === 1) this.referenceCenter = this.state.quad ? quadCenter(this.state.quad) : { x: 0.5, y: 0.5 };
      this.lastCaptureAt = performance.now();
      this.stability.reset();
      this.set({
        framesCaptured: count,
        capturing: false,
        stable: false,
        debug: { ...this.state.debug, lastCapture: `${String(frame.width)}×${String(frame.height)} via ${frame.method}` },
      });
      if (isComplete(count)) {
        // One message: two announcements in the same tick render as only the last.
        await this.finish(`Frame ${String(count)} captured. `);
        return;
      }
      announce(`Frame ${String(count)} captured`);
      const next = targetFor(count);
      if (next) setTimeout(() => {
        if (this.state.framesCaptured === count) announce(`Move to target ${String(count)} of 4`);
      }, 900);
      this.updateInstruction();
    } catch (error) {
      this.set({ capturing: false });
      announce(error instanceof Error ? error.message : 'Capture failed');
    }
  }

  async undo(): Promise<void> {
    if (this.state.framesCaptured === 0 || this.state.capturing || this.state.processing) return;
    const count = await getCvClient().undoFrame();
    if (count === 0) {
      this.referenceCenter = undefined;
      this.grabber.reset();
    }
    this.lastTargetKey = '';
    this.stability.reset();
    this.lastCaptureAt = performance.now(); // don't immediately auto-recapture
    this.set({ framesCaptured: count, reticle: count === 0 ? undefined : this.state.reticle });
    announce(`Frame ${String(count + 1)} removed. ${String(count)} of ${String(TOTAL_FRAMES)} frames captured.`);
    this.updateInstruction();
  }

  /** Processes the captured frames and opens Review. */
  async finish(announcementPrefix = ''): Promise<void> {
    const frames = this.state.framesCaptured;
    if (!canFinish(frames) || this.state.processing) return;
    this.stopDetection();
    this.set({ processing: { label: 'Processing glare removal', fraction: 0 } });
    announce(`${announcementPrefix}Processing glare removal`);
    try {
      const processed = await getCvClient().process({
        workingMaxEdge: this.state.workingEdge,
        onStage: (m) => {
          const label = STAGE_LABELS[m.stage](m.frame, m.frames);
          this.set({ processing: { label, fraction: stageFraction(m) } });
          announceThrottled(label);
        },
      });
      cancelThrottled();
      adoptProcessed(processed, frames);
      this.set({ processing: undefined });
      announce('Glare removal finished. Opening review.');
      this.stop();
      location.hash = '#/review';
    } catch (error) {
      cancelThrottled();
      const message =
        error instanceof CvError && error.code === 'not-enough-frames'
          ? `${error.message} Retake the photo, tilting less between frames.`
          : `Processing failed: ${error instanceof Error ? error.message : String(error)}`;
      await this.resetFrames();
      this.set({ processing: undefined, error: message });
      announce(message);
      this.startDetection();
    }
  }

  /** Clears captured frames to start the scan over. */
  async resetFrames(): Promise<void> {
    await getCvClient().reset();
    this.referenceCenter = undefined;
    this.grabber.reset();
    this.lastTargetKey = '';
    this.set({ framesCaptured: 0, reticle: undefined, onTarget: false });
    this.updateInstruction();
  }

  dismissError(): void {
    this.set({ error: undefined });
  }

  /** Stops the camera and detection (leaving the view). */
  stop(): void {
    this.stopDetection();
    stopStream(this.stream);
    this.stream = undefined;
    if (this.video) this.video.srcObject = null;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.listeners.clear();
  }
}
