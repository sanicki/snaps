/**
 * One place for every setting: a gear button that opens the settings dialog.
 * The capture view passes its controller so the camera settings appear;
 * elsewhere only the app-wide ones do.
 */
import { useEffect, useState } from 'preact/hooks';
import { lensLabel } from '../camera/devices.ts';
import { WORKING_EDGES, type CaptureController, type CaptureState } from '../capture/controller.ts';
import { formatBytes, type ExportFormat } from '../gallery/export.ts';
import { getCvClient, type CvLoadState } from '../lib/cv-client.ts';
import { getCaptureLog } from '../state/capture-log.ts';
import { setPhotoFormat, usePhotoFormat } from '../state/preferences.ts';
import { storageInfo, type StorageInfo } from '../storage/gallery.ts';
import { applyThemeMode, loadThemeMode, saveThemeMode, THEME_MODES, type ThemeMode } from '../theme/theme-mode.ts';
import { announce } from './announcer.ts';
import { DebugExport } from './DebugExport.tsx';
import { Dialog } from './Dialog.tsx';
import { Icon } from './Icon.tsx';

export interface CaptureSettings {
  readonly state: CaptureState | undefined;
  readonly controller: CaptureController | undefined;
}

export function describeEngine(state: CvLoadState): string {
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

const THEME_LABELS: Record<ThemeMode, string> = { system: 'Match the device', light: 'Light', dark: 'Dark' };

function safeStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The gear button and its dialog. `onScrim` styles the button for the camera view. */
export function SettingsButton({ capture, onScrim = false }: { readonly capture?: CaptureSettings; readonly onScrim?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        class={onScrim ? 'icon-btn icon-btn--on-scrim state-layer' : 'icon-btn state-layer'}
        aria-label="Settings"
        data-testid="settings-button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="settings" />
      </button>
      <SettingsDialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        {...(capture ? { capture } : {})}
      />
    </>
  );
}

function SettingsDialog({ open, onClose, capture }: { readonly open: boolean; readonly onClose: () => void; readonly capture?: CaptureSettings }) {
  const [engine, setEngine] = useState<CvLoadState>(() => getCvClient().state);
  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode(safeStorage()));
  const [storage, setStorage] = useState<StorageInfo | undefined>();
  const format = usePhotoFormat();

  useEffect(() => getCvClient().subscribe(setEngine), []);
  useEffect(() => {
    if (open) void storageInfo().then(setStorage);
  }, [open]);

  const chooseTheme = (mode: ThemeMode): void => {
    setTheme(mode);
    applyThemeMode(document.documentElement, mode);
    saveThemeMode(safeStorage(), mode);
    announce(`Theme set to ${THEME_LABELS[mode]}`);
  };

  const state = capture?.state;
  const controller = capture?.controller;
  const frames = state?.framesCaptured ?? 0;
  const hasLog = getCaptureLog().frames.length > 0;

  return (
    <Dialog open={open} onClose={onClose} labelledBy="settings-title" class="dialog--settings" testId="settings">
      <div class="settings__header">
        <h2 id="settings-title" class="headline-small">
          Settings
        </h2>
        <button type="button" class="icon-btn state-layer" aria-label="Close settings" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      {capture && (
        <section class="settings__section" aria-labelledby="settings-camera">
          <h3 id="settings-camera" class="title-small">
            Camera
          </h3>
          <button
            type="button"
            role="switch"
            class="switch state-layer"
            aria-checked={state?.autoCapture ?? true}
            aria-describedby="auto-capture-hint"
            data-testid="auto-capture"
            onClick={() => controller?.setAutoCapture(!(state?.autoCapture ?? true))}
          >
            <span class="switch__track" aria-hidden="true">
              <span class="switch__thumb" />
            </span>
            <span class="label-large">Auto-capture</span>
          </button>
          <p id="auto-capture-hint" class="body-small on-surface-variant">
            Takes each dot's photo when the circle covers it and the phone is still.
          </p>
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
        </section>
      )}

      <fieldset class="settings__section">
        <legend class="title-small">Theme</legend>
        {THEME_MODES.map((mode) => (
          <label key={mode} class="radio state-layer">
            <input
              type="radio"
              name="theme"
              value={mode}
              checked={theme === mode}
              data-testid={`theme-${mode}`}
              onChange={() => {
                chooseTheme(mode);
              }}
            />
            <span class="body-large">{THEME_LABELS[mode]}</span>
          </label>
        ))}
      </fieldset>

      <fieldset class="settings__section">
        <legend class="title-small">Photo format</legend>
        <p class="body-small on-surface-variant">For Save and Share in My Scans.</p>
        {(['jpeg', 'png'] as const satisfies readonly ExportFormat[]).map((f) => (
          <label key={f} class="radio state-layer">
            <input
              type="radio"
              name="photo-format"
              value={f}
              checked={format === f}
              onChange={() => {
                setPhotoFormat(f);
                announce(`Photos will be saved as ${f === 'png' ? 'PNG' : 'JPEG'}`);
              }}
            />
            <span class="body-large">{f === 'png' ? 'PNG (lossless, larger)' : 'JPEG (smaller)'}</span>
          </label>
        ))}
      </fieldset>

      <section class="settings__section" aria-labelledby="settings-storage">
        <h3 id="settings-storage" class="title-small">
          Storage
        </h3>
        <p class="body-medium on-surface-variant" data-testid="storage-estimate">
          {storage?.usage !== undefined
            ? `This app is using ${formatBytes(storage.usage)}${storage.quota ? ` of ${formatBytes(storage.quota)} available` : ''} on this device.`
            : 'Scans are stored on this device.'}{' '}
          {storage?.persisted === true
            ? 'Your browser keeps this storage unless you clear it.'
            : storage?.persisted === false
              ? 'Your browser may clear this storage when space runs low.'
              : ''}
        </p>
        <p class="body-medium on-surface-variant">
          Scans never leave your device. On iPhone and iPad, Safari may clear saved scans after a while unless you add
          this app to your Home Screen.
        </p>
      </section>

      <details class="settings__section debug-panel">
        <summary class="label-large">Diagnostics</summary>
        <dl class="body-small">
          <dt>Engine</dt>
          <dd data-testid="cv-status" data-state={engine.status}>
            {describeEngine(engine)}
          </dd>
          {capture && (
            <>
              <dt>Stream</dt>
              <dd data-testid="debug-stream">{state?.debug.stream ?? '–'}</dd>
              <dt>Last capture</dt>
              <dd data-testid="debug-capture">{state?.debug.lastCapture ?? '–'}</dd>
              <dt>Detection</dt>
              <dd>{String(state?.debug.detectFps ?? 0)} fps</dd>
            </>
          )}
        </dl>
        {hasLog && <DebugExport label="Latest scan" />}
      </details>
    </Dialog>
  );
}
