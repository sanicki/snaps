import { useState } from 'preact/hooks';
import { downloadRawFrames } from '../lib/debug-export.ts';
import { getCaptureLog } from '../state/capture-log.ts';
import { announce } from './announcer.ts';
import { Icon } from './Icon.tsx';

/**
 * Debug details for the current scan and a download of its raw frames (one
 * ZIP with every capture and a capture.json), to diagnose poor results.
 */
export function DebugExport({ label = 'Debug' }: { readonly label?: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const log = getCaptureLog();
  const first = log.frames[0];
  return (
    <details class="debug-panel" data-testid="debug-export">
      <summary class="label-large">{label}</summary>
      <dl class="body-small">
        <dt>Capture</dt>
        <dd>{first ? `${String(first.width)}×${String(first.height)} via ${first.method}` : '–'}</dd>
        <dt>Frames</dt>
        <dd>
          {String(log.frames.length)}
          {log.blurryRejected > 0 ? ` (${String(log.blurryRejected)} blurry rejected)` : ''}
        </dd>
        {log.lens && (
          <>
            <dt>Lens</dt>
            <dd>{log.lens}</dd>
          </>
        )}
      </dl>
      <button
        type="button"
        class="btn btn-outlined state-layer"
        aria-disabled={busy}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          void downloadRawFrames()
            .then((n) => {
              const text =
                n > 0
                  ? `Downloading ${String(n)} raw frames.`
                  : 'The raw frames are gone: they are only kept until you retake, start a new scan or reload.';
              setMessage(text);
              announce(text);
            })
            .catch((e: unknown) => {
              setMessage(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <Icon name="download" />
        {busy ? 'Preparing…' : 'Download raw frames'}
      </button>
      {message && <p class="body-small" role="status">{message}</p>}
    </details>
  );
}
