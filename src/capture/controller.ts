/**
 * Drives the Capture view: camera lifecycle, the live loop (at most one
 * preview frame in flight; frames are dropped while the worker is busy),
 * auto and manual capture, undo, and processing.
 *
 * Before frame 1 the loop detects the photo's outline. After frame 1 it
 * tracks the photo by feature matching against the frame-1 preview, keeps
 * the four dots on the photo, and captures when the center circle covers
 * one (PhotoScan-style).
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
import type { Homography, Quad } from '../cv/geometry.ts';
import {
  DEFAULT_WORKING_MAX_EDGE,
  MAX_WORKING_MAX_EDGE,
  MIN_RELATIVE_SHARPNESS,
  type NormalizedRect,
  type PipelineStage,
  type StageMessage,
} from '../cv/protocol.ts';
import { regionForQuad } from '../cv/roi.ts';
import { CvError, getCvClient } from '../lib/cv-client.ts';
import { logBlurryRejected, logFrame, logProcessed, logProcessing, logUndo, startCaptureLog } from '../state/capture-log.ts';
import { adoptProcessed } from '../state/session.ts';
import { announce, announceThrottled, cancelThrottled } from '../ui/announcer.ts';
import {
  canFinish,
  DOT_COUNT,
  dotName,
  dotsForQuad,
  dotsLeft,
  instruction,
  isComplete,
  isOnDot,
  nearestDot,
  projectQuad,
  shouldAutoCapture,
  TOTAL_FRAMES,
} from './guidance.ts';
import { QuadSmoother, StabilityTracker } from './smoothing.ts';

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
  /** Frame 1: smoothed outline detection. Later: the tracked outline. Normalized to the video frame. */
  readonly quad: Quad | undefined;
  readonly stable: boolean;
  readonly framesCaptured: number;
  /** Dot positions in the current view (normalized), once frame 1 is captured. */
  readonly dots: Quad | undefined;
  /** Which dots have been captured, by dot index. */
  readonly capturedDots: readonly boolean[];
  /** The photo is being tracked (after frame 1). */
  readonly tracking: boolean;
  /** Index of the dot the center circle covers, if any. */
  readonly onDot: number | undefined;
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

// Renamed (was 'camera-device-id') so a lens remembered while the default
// could wrongly be Android's camera 2 doesn't keep overriding camera 0.
const LENS_KEY = 'camera-lens';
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
  refine: (f, n) => `Refining alignment of frame ${String(f + 1)} of ${String(n)}`,
  normalize: (f, n) => `Matching exposure of frame ${String(f + 1)} of ${String(n)}`,
  blend: (f, n) => `Removing glare with frame ${String(f + 1)} of ${String(n)}`,
  finish: () => 'Finishing',
};

/** Fraction of the work done when a stage starts. */
function stageFraction(m: StageMessage): number {
  if (m.stage === 'reference') return 0.02;
  if (m.stage === 'finish') return 0.97;
  const perFrame = 0.92 / Math.max(1, m.frames - 1);
  const within = { align: 0, refine: 0.45, normalize: 0.7, blend: 0.85 }[m.stage];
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
  private lastCaptureAt = 0;
  private detectTimes: number[] = [];
  private lastQuadPresent = false;
  /** Dots and outline in frame-1 preview coordinates. */
  private dotRefs: Quad | undefined;
  private outlineRef: Quad | undefined;
  /** Dot indices in capture order, for undo. */
  private captureOrder: number[] = [];
  private dotSmoother = new QuadSmoother({ alpha: 0.6, resetDistance: 0.25, maxMisses: 6 });
  // Stricter than the outline check: dot frames are hand-held and can blur.
  private dotStability = new StabilityTracker({ durationMs: 500, tolerance: 0.008 });
  /** Frame 1's sharpness, to reject blurred dot frames. */
  private referenceSharpness = 0;
  /** The print's region in frame 1 (normalized), when its outline was found. */
  private region: NormalizedRect | undefined;
  private lastOnDot: number | undefined;
  private lastTracking = false;

  state: CaptureState = {
    camera: 'idle',
    error: undefined,
    cameras: [],
    deviceId: undefined,
    quad: undefined,
    stable: false,
    framesCaptured: 0,
    dots: undefined,
    capturedDots: [false, false, false, false],
    tracking: false,
    onDot: undefined,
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

  private inDotPhase(): boolean {
    return this.dotRefs !== undefined;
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

  /** One detection or tracking request at a time; the next starts only after the previous answer. */
  private async detectLoop(): Promise<void> {
    while (this.isDetecting()) {
      const started = performance.now();
      if (this.video && !this.state.capturing) {
        try {
          const bitmap = await this.preview.grab(this.video);
          if (bitmap && this.isDetecting()) {
            // The phase can change while awaiting (a capture or undo), so re-check it after.
            if (this.inDotPhase()) {
              const h = await getCvClient().track(bitmap);
              if (this.isDetecting() && this.inDotPhase()) this.onTracked(h ?? undefined);
            } else {
              const result = await getCvClient().detect(bitmap);
              if (this.isDetecting() && !this.inDotPhase()) this.onDetection(result?.corners);
            }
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

  private countRate(now: number): void {
    this.detectTimes.push(now);
    while ((this.detectTimes[0] ?? Infinity) < now - 1000) this.detectTimes.shift();
  }

  private autoCaptureCheck(now: number, onDot: boolean): void {
    if (
      shouldAutoCapture({
        enabled: this.state.autoCapture,
        framesCaptured: this.state.framesCaptured,
        busy: this.state.capturing || this.state.processing !== undefined,
        now,
        lastCaptureAt: this.lastCaptureAt,
        stable: this.state.stable,
        tracking: this.state.tracking,
        onDot,
      })
    ) {
      void this.capture(this.state.onDot);
    }
  }

  /** Frame 1: outline detection. */
  private onDetection(corners: Quad | undefined): void {
    const now = performance.now();
    this.countRate(now);
    const quad = this.smoother.update(corners);
    const stable = this.stability.update(quad, now);
    if (Boolean(quad) !== this.lastQuadPresent) {
      this.lastQuadPresent = Boolean(quad);
      if (quad) announce('Photo detected');
    }
    this.set({ quad, stable, debug: { ...this.state.debug, detectFps: this.detectTimes.length } });
    this.updateInstruction();
    this.autoCaptureCheck(now, false);
  }

  /** Frames 2-5: the photo's position from tracking (undefined when it wasn't found). */
  private onTracked(h: Homography | undefined): void {
    const now = performance.now();
    this.countRate(now);
    const refs = this.dotRefs;
    if (!refs) return;
    const dots = this.dotSmoother.update(h ? projectQuad(h, refs) : undefined);
    const quad = h && this.outlineRef ? projectQuad(h, this.outlineRef) : undefined;
    const tracking = dots !== undefined;
    const stable = this.dotStability.update(dots, now);
    const aspect = this.aspect();
    const nearest = dots ? nearestDot(dots, this.state.capturedDots, aspect) : undefined;
    const onDot = nearest && isOnDot(nearest.distance) ? nearest.index : undefined;

    if (tracking !== this.lastTracking) {
      this.lastTracking = tracking;
      if (!tracking) announce('Photo lost. Point the camera back at the photo.');
    }
    if (onDot !== this.lastOnDot) {
      this.lastOnDot = onDot;
      if (onDot !== undefined) announce(`Over the ${dotName(onDot)} dot. Hold still.`);
    }

    this.set({ quad, dots, tracking, stable, onDot, debug: { ...this.state.debug, detectFps: this.detectTimes.length } });
    this.updateInstruction();
    this.autoCaptureCheck(now, onDot !== undefined);
  }

  /** Width / height of the camera picture. */
  private aspect(): number {
    const v = this.video;
    return v?.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3;
  }

  private updateInstruction(): void {
    const text =
      this.state.camera === 'live'
        ? instruction({
            framesCaptured: this.state.framesCaptured,
            hasQuad: Boolean(this.state.quad),
            stable: this.state.stable,
            tracking: this.state.tracking,
            onDot: this.state.onDot !== undefined,
          })
        : this.state.instruction;
    if (text !== this.state.instruction) this.set({ instruction: text });
  }

  // ---- Capture ----

  /**
   * Captures one frame (auto or from the capture button). After frame 1,
   * `dot` is the dot it counts for; the capture button picks the dot under
   * the circle, else the nearest one left, so it always works.
   */
  async capture(dot?: number): Promise<void> {
    const video = this.video;
    if (!video || this.state.capturing || this.state.processing || this.state.camera !== 'live') return;
    if (isComplete(this.state.framesCaptured)) return;
    this.set({ capturing: true });
    try {
      const first = this.state.framesCaptured === 0;
      // Frame 1's preview becomes the tracking reference: grab it with the photo.
      const preview = first ? await this.preview.grab(video) : undefined;
      const frame = await this.grabber.grab(video, this.stream?.getVideoTracks()[0]);
      const { count, sharpness } = await getCvClient().addFrame(frame.bitmap);
      if (!first && sharpness < MIN_RELATIVE_SHARPNESS * this.referenceSharpness) {
        // Motion blur would soften the whole result: drop the frame and retry.
        await getCvClient().undoFrame();
        this.lastCaptureAt = performance.now();
        this.dotStability.reset();
        this.set({ capturing: false, stable: false });
        logBlurryRejected();
        announce('That frame was blurry. Hold still over the dot.');
        return;
      }
      const captured = [...this.state.capturedDots];
      if (first) {
        const track = this.stream?.getVideoTracks()[0];
        startCaptureLog(this.state.cameras.find((c) => c.deviceId === this.state.deviceId)?.label ?? track?.label, track?.getSettings());
        this.referenceSharpness = sharpness;
        this.region = this.regionFor(this.state.quad, frame.width, frame.height);
        this.outlineRef = this.state.quad;
        this.dotRefs = dotsForQuad(this.state.quad);
        this.captureOrder = [];
        this.dotSmoother.reset();
        this.dotStability.reset();
        this.lastOnDot = undefined;
        this.lastTracking = true;
        const features = preview ? await getCvClient().trackStart(preview) : 0;
        if (features < 40) announce('This photo has little detail to follow. Use the capture button for each dot.');
      } else {
        const index = dot ?? this.state.onDot ?? this.fallbackDot(captured);
        if (index !== undefined) {
          captured[index] = true;
          this.captureOrder.push(index);
        }
      }
      const dotIndex = first ? undefined : this.captureOrder.at(-1);
      logFrame({ width: frame.width, height: frame.height, method: frame.method, sharpness, ...(dotIndex === undefined ? {} : { dot: dotIndex }) });
      this.lastCaptureAt = performance.now();
      this.stability.reset();
      this.dotStability.reset();
      this.set({
        framesCaptured: count,
        capturedDots: captured,
        tracking: first ? true : this.state.tracking,
        onDot: undefined,
        capturing: false,
        stable: false,
        debug: { ...this.state.debug, lastCapture: `${String(frame.width)}×${String(frame.height)} via ${frame.method}` },
      });
      if (isComplete(count)) {
        // One message: two announcements in the same tick render as only the last.
        await this.finish(`Frame ${String(count)} captured. `);
        return;
      }
      const left = dotsLeft(count);
      announce(
        first
          ? 'Frame 1 captured. Move the phone until the circle covers one of the 4 dots.'
          : `Frame ${String(count)} captured. ${String(left)} ${left === 1 ? 'dot' : 'dots'} left.`,
      );
      this.updateInstruction();
    } catch (error) {
      this.set({ capturing: false });
      announce(error instanceof Error ? error.message : 'Capture failed');
    }
  }

  /**
   * A hint for the print's region in frame 1, from the preview's outline. The
   * worker detects the region on frame 1's photo itself and uses this only
   * if that fails. Undefined when no outline was found, or when the photo's
   * shape differs from the preview's (Android's takePhoto can use a
   * different crop, so preview coordinates wouldn't map).
   */
  private regionFor(quad: Quad | undefined, width: number, height: number): NormalizedRect | undefined {
    const v = this.video;
    if (!quad || !v?.videoWidth || !v.videoHeight) return undefined;
    const previewAspect = v.videoWidth / v.videoHeight;
    if (Math.abs(width / height / previewAspect - 1) > 0.02) return undefined;
    return regionForQuad(quad);
  }

  /** The dot a manual capture counts for when the circle isn't on one. */
  private fallbackDot(captured: readonly boolean[]): number | undefined {
    const dots = this.state.dots;
    if (dots) return nearestDot(dots, captured, this.aspect())?.index;
    const free = Array.from({ length: DOT_COUNT }, (_, i) => i).find((i) => !captured[i]);
    return free;
  }

  async undo(): Promise<void> {
    if (this.state.framesCaptured === 0 || this.state.capturing || this.state.processing) return;
    const count = await getCvClient().undoFrame();
    logUndo();
    const captured = [...this.state.capturedDots];
    if (count === 0) {
      await getCvClient().trackStop();
      this.clearDots();
      this.region = undefined;
      this.grabber.reset();
      captured.fill(false);
    } else {
      const last = this.captureOrder.pop();
      if (last !== undefined) captured[last] = false;
    }
    this.stability.reset();
    this.dotStability.reset();
    this.lastOnDot = undefined;
    this.lastCaptureAt = performance.now(); // don't immediately auto-recapture
    this.set({
      framesCaptured: count,
      capturedDots: captured,
      ...(count === 0 ? { dots: undefined, tracking: false, onDot: undefined, quad: undefined } : {}),
    });
    announce(`Frame ${String(count + 1)} removed. ${String(count)} of ${String(TOTAL_FRAMES)} frames captured.`);
    this.updateInstruction();
  }

  private clearDots(): void {
    this.dotRefs = undefined;
    this.outlineRef = undefined;
    this.captureOrder = [];
    this.dotSmoother.reset();
    this.dotStability.reset();
    this.smoother.reset();
    this.lastQuadPresent = false;
  }

  /** Processes the captured frames and opens Review. */
  async finish(announcementPrefix = ''): Promise<void> {
    const frames = this.state.framesCaptured;
    if (!canFinish(frames) || this.state.processing) return;
    this.stopDetection();
    this.set({ processing: { label: 'Processing glare removal', fraction: 0 } });
    announce(`${announcementPrefix}Processing glare removal`);
    logProcessing(this.region, this.state.workingEdge);
    try {
      const processed = await getCvClient().process({
        workingMaxEdge: this.state.workingEdge,
        ...(this.region ? { region: this.region } : {}),
        onStage: (m) => {
          const label = STAGE_LABELS[m.stage](m.frame, m.frames);
          this.set({ processing: { label, fraction: stageFraction(m) } });
          announceThrottled(label);
        },
      });
      cancelThrottled();
      logProcessed(processed);
      adoptProcessed(processed, frames);
      this.set({ processing: undefined });
      announce('Glare removal finished. Opening review.');
      this.stop();
      location.hash = '#/review';
    } catch (error) {
      cancelThrottled();
      const message =
        error instanceof CvError && error.code === 'not-enough-frames'
          ? `${error.message} Retake the photo, holding the phone steady at each dot.`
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
    this.clearDots();
    this.region = undefined;
    this.grabber.reset();
    this.set({
      framesCaptured: 0,
      dots: undefined,
      capturedDots: [false, false, false, false],
      tracking: false,
      onDot: undefined,
      quad: undefined,
    });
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
