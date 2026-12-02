import { useEffect, useRef, useState } from 'preact/hooks';
import { lensLabel } from '../camera/devices.ts';
import { CaptureController, WORKING_EDGES, type CaptureState } from '../capture/controller.ts';
import { canFinish, isComplete, MIN_FRAMES, TOTAL_FRAMES } from '../capture/guidance.ts';
import { drawOverlay } from '../capture/overlay.ts';
import { getCvClient, type CvLoadState } from '../lib/cv-client.ts';
import { Icon } from '../ui/Icon.tsx';
import { ViewTitle } from './ViewTitle.tsx';
import { DebugExport } from '../ui/DebugExport.tsx';

function describeEngine(state: CvLoadState): string {
  switch (state.status) {
    case 'loading':
      return state.phase === 'download'
        ? `Downloading image engine… ${String(Math.round(state.fraction * 100))}%`
        : 'Starting image engine…';
    case 'ready':
      return `Image engine ready (OpenCV ${state.opencvVersion})`;
    case 'error':
      return `Image engine failed to load: ${state.message}`;
  }
}

/** Capture view: live camera, outline overlay, guidance and capture controls. */
export function CaptureView({ focusTitle }: { readonly focusTitle: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<CaptureController | undefined>(undefined);
  const [state, setState] = useState<CaptureState | undefined>();
  const [engine, setEngine] = useState<CvLoadState>(() => getCvClient().state);

  useEffect(() => getCvClient().subscribe(setEngine), []);

  useEffect(() => {
    const controller = new CaptureController();
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe(setState);
    if (videoRef.current) void controller.attach(videoRef.current);
    return () => {
      unsubscribe();
      controller.dispose();
    };
  }, []);

  // Redraw the overlay on every state change and on resize.
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || !state) return;
    drawOverlay(canvas, video, state);
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      const video = videoRef.current;
      const s = controllerRef.current?.state;
      if (video && s) drawOverlay(canvas, video, s);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, []);

  const controller = controllerRef.current;
  const live = state?.camera === 'live';
  const frames = state?.framesCaptured ?? 0;
  const busy = state?.capturing === true || state?.processing !== undefined;
  const shutterDisabled = !live || busy || isComplete(frames);
  const undoDisabled = frames === 0 || busy;
  const finishDisabled = !canFinish(frames) || busy;

  return (
    <section class="view view--capture" aria-labelledby="capture-title">
      <div id="capture-title">
        <ViewTitle focusOnMount={focusTitle}>Capture</ViewTitle>
      </div>

      <div class="viewfinder">
        <video
          ref={videoRef}
          class="viewfinder__video"
          muted
          playsInline
          autoPlay
          aria-label="Camera preview"
          data-testid="camera-video"
        />
        <canvas ref={canvasRef} class="viewfinder__canvas" aria-hidden="true" />

        <div class="viewfinder__overlay viewfinder__overlay--top">
          <p class="body-medium" data-testid="capture-instruction">
            {engine.status === 'ready' ? state?.instruction : describeEngine(engine)}
          </p>
          <p class="label-large" data-testid="frame-count">
            Frame {String(Math.min(frames + 1, TOTAL_FRAMES))} of {String(TOTAL_FRAMES)}
            <span class="frame-dots" aria-hidden="true">
              {Array.from({ length: TOTAL_FRAMES }, (_, i) => (
                <span key={i} class={i < frames ? 'frame-dot frame-dot--done' : 'frame-dot'} />
              ))}
            </span>
            <span class="visually-hidden">, {String(frames)} captured</span>
          </p>
        </div>

        {state && !live && (
          <div class="viewfinder__center">
            {state.camera === 'starting' && <p class="body-large">Starting camera…</p>}
            {(state.camera === 'idle' || state.camera === 'error') && (
              <>
                <p class="body-large">
                  {state.camera === 'error' ? state.error : 'Allow camera access to scan a photo.'}
                </p>
                <button
                  type="button"
                  class="btn btn-on-scrim state-layer"
                  onClick={() => void controller?.start()}
                >
                  <Icon name="photoCamera" />
                  {state.camera === 'error' ? 'Try again' : 'Start camera'}
                </button>
              </>
            )}
            {state.camera === 'unsupported' && <p class="body-large">{state.error}</p>}
          </div>
        )}

        {state?.processing && (
          <div class="viewfinder__center viewfinder__center--processing" data-testid="processing">
            <p class="title-medium">Processing glare removal</p>
            <p class="body-medium">{state.processing.label}</p>
            <progress
              class="viewfinder__progress"
              max={1}
              value={state.processing.fraction}
              aria-label="Glare removal progress"
            />
          </div>
        )}

        <div class="viewfinder__overlay viewfinder__overlay--bottom capture-controls">
          <button
            type="button"
            class="icon-btn icon-btn--on-scrim state-layer"
            aria-label="Undo last frame"
            aria-disabled={undoDisabled}
            onClick={() => {
              if (!undoDisabled) void controller?.undo();
            }}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            class="shutter state-layer"
            aria-label={`Capture frame ${String(Math.min(frames + 1, TOTAL_FRAMES))} of ${String(TOTAL_FRAMES)}`}
            aria-disabled={shutterDisabled}
            data-testid="shutter"
            onClick={() => {
              if (!shutterDisabled) void controller?.capture();
            }}
          >
            <span class="shutter__inner" />
          </button>
          <button
            type="button"
            class="btn btn-on-scrim state-layer"
            aria-disabled={finishDisabled}
            aria-describedby="finish-hint"
            onClick={() => {
              if (!finishDisabled) void controller?.finish();
            }}
          >
            <Icon name="check" />
            Finish
          </button>
          <span id="finish-hint" class="visually-hidden">
            Needs at least {String(MIN_FRAMES)} frames.
          </span>
        </div>
      </div>

      {state?.error && live && (
        <div class="card card-filled banner" role="alert">
          <p class="body-medium">{state.error}</p>
          <button
            type="button"
            class="icon-btn state-layer"
            aria-label="Dismiss message"
            onClick={() => controller?.dismissError()}
          >
            <Icon name="close" />
          </button>
        </div>
      )}

      <div class="capture-settings">
        {state && state.cameras.length > 1 && (
          <label class="field">
            <span class="label-large">Lens</span>
            <select
              class="field__select"
              value={state.deviceId}
              disabled={frames > 0}
              aria-describedby={frames > 0 ? 'lens-locked' : undefined}
              onChange={(e) => void controller?.selectLens(e.currentTarget.value)}
            >
              {state.cameras.map((c, i) => (
                <option key={c.deviceId} value={c.deviceId}>
                  {lensLabel(c, i)}
                </option>
              ))}
            </select>
            {frames > 0 && (
              <span id="lens-locked" class="body-small on-surface-variant">
                The lens can't change during a scan.
              </span>
            )}
          </label>
        )}
        <button
          type="button"
          role="switch"
          class="switch state-layer"
          aria-checked={state?.autoCapture ?? true}
          data-testid="auto-capture"
          onClick={() => controller?.setAutoCapture(!(state?.autoCapture ?? true))}
        >
          <span class="switch__track" aria-hidden="true">
            <span class="switch__thumb" />
          </span>
          <span class="label-large">Auto-capture</span>
        </button>
        <label class="field">
          <span class="label-large">Detail</span>
          <select
            class="field__select"
            value={String(state?.workingEdge ?? WORKING_EDGES[0])}
            disabled={state?.processing !== undefined}
            aria-describedby="detail-hint"
            onChange={(e) => controller?.setWorkingEdge(Number(e.currentTarget.value))}
          >
            <option value={String(WORKING_EDGES[0])}>Standard ({String(WORKING_EDGES[0])} px)</option>
            <option value={String(WORKING_EDGES[1])}>High ({String(WORKING_EDGES[1])} px)</option>
          </select>
          <span id="detail-hint" class="body-small on-surface-variant">
            High uses more memory and may fail on older phones.
          </span>
        </label>
        <details class="debug-panel">
          <summary class="label-large">Camera details</summary>
          <dl class="body-small">
            <dt>Stream</dt>
            <dd data-testid="debug-stream">{state?.debug.stream ?? '–'}</dd>
            <dt>Last capture</dt>
            <dd data-testid="debug-capture">{state?.debug.lastCapture ?? '–'}</dd>
            <dt>Detection</dt>
            <dd>{String(state?.debug.detectFps ?? 0)} fps</dd>
            <dt>Engine</dt>
            <dd data-testid="cv-status" data-state={engine.status}>
              {describeEngine(engine)}
            </dd>
          </dl>
          {frames > 0 && <DebugExport label="Raw frames" />}
        </details>
      </div>
    </section>
  );
}
