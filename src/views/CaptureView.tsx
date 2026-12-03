import { useEffect, useRef, useState } from 'preact/hooks';
import { CaptureController, type CaptureState } from '../capture/controller.ts';
import { canFinish, isComplete, MIN_FRAMES, TOTAL_FRAMES } from '../capture/guidance.ts';
import { drawOverlay } from '../capture/overlay.ts';
import { getCvClient, type CvLoadState } from '../lib/cv-client.ts';
import { routeHref } from '../router.ts';
import { hasUnsavedScan } from '../state/session.ts';
import { Icon } from '../ui/Icon.tsx';
import { describeEngine, SettingsButton } from '../ui/Settings.tsx';
import { ViewTitle } from './ViewTitle.tsx';

/** Capture view: live camera, outline overlay, guidance and capture controls. */
export function CaptureView({ focusTitle }: { readonly focusTitle: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<CaptureController | undefined>(undefined);
  const [state, setState] = useState<CaptureState | undefined>();
  const [engine, setEngine] = useState<CvLoadState>(() => getCvClient().state);

  const [unsaved, setUnsaved] = useState(false);

  useEffect(() => getCvClient().subscribe(setEngine), []);

  // A scan left in Review without saving can be continued from here.
  useEffect(() => {
    void hasUnsavedScan().then(setUnsaved);
  }, []);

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
        <ViewTitle focusOnMount={focusTitle} hidden>
          Scan
        </ViewTitle>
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
          <div class="capture-guide">
            <p class="body-large" data-testid="capture-instruction">
              {engine.status === 'ready' ? state?.instruction : describeEngine(engine)}
            </p>
            <p class="frame-dots" data-testid="frame-count">
              {Array.from({ length: TOTAL_FRAMES }, (_, i) => (
                <span key={i} aria-hidden="true" class={i < frames ? 'frame-dot frame-dot--done' : 'frame-dot'} />
              ))}
              <span class="visually-hidden">
                Frame {String(Math.min(frames + 1, TOTAL_FRAMES))} of {String(TOTAL_FRAMES)}, {String(frames)} captured
              </span>
            </p>
          </div>
          <SettingsButton capture={{ state, controller: controllerRef.current }} onScrim />
        </div>

        {unsaved && frames === 0 && !state?.processing && (
          <a class="btn btn-on-scrim state-layer capture-continue" href={routeHref('review')}>
            <Icon name="cropRotate" />
            Continue unsaved scan
          </a>
        )}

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

        {state?.error && live && (
          <div class="capture-error" role="alert">
            <p class="body-medium">{state.error}</p>
            <button
              type="button"
              class="icon-btn icon-btn--on-scrim state-layer"
              aria-label="Dismiss message"
              onClick={() => controller?.dismissError()}
            >
              <Icon name="close" />
            </button>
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
    </section>
  );
}
