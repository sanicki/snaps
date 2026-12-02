/**
 * The scan currently being reviewed. The worker holds the pixels; this holds
 * what the UI needs (scan info and the user's edits). A copy is persisted to
 * IndexedDB so a refresh on Review restores it.
 */
import { useEffect, useState } from 'preact/hooks';
import { frameQuad } from '../cv/geometry.ts';
import type { ProcessedResponse } from '../cv/protocol.ts';
import { getCvClient } from '../lib/cv-client.ts';
import { clearDraft, loadDraft, saveDraft, saveDraftEdits } from '../storage/draft.ts';
import type { Edits, ScanInfo } from '../storage/schema.ts';

export interface ScanResult {
  readonly info: ScanInfo;
  readonly initialEdits: Edits;
}

type Listener = (result: ScanResult | undefined) => void;
const listeners = new Set<Listener>();
let current: ScanResult | undefined;
let latestEdits: Edits | undefined;
let draftWrite: Promise<void> = Promise.resolve();

function publish(result: ScanResult | undefined): void {
  current = result;
  latestEdits = result?.initialEdits;
  for (const l of listeners) l(result);
}

export function getScanResult(): ScanResult | undefined {
  return current;
}

export function useScanResult(): ScanResult | undefined {
  const [value, setValue] = useState(current);
  useEffect(() => {
    listeners.add(setValue);
    setValue(current);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}

/** Takes a fresh pipeline result into Review and persists it in the background. */
export function adoptProcessed(processed: ProcessedResponse, frameCount: number): void {
  const info: ScanInfo = {
    width: processed.width,
    height: processed.height,
    corners: processed.corners,
    cornersDetected: processed.cornersDetected,
    accepted: processed.accepted,
    rejected: processed.rejected,
    frameCount,
    durationMs: processed.durationMs,
  };
  publish({ info, initialEdits: { corners: processed.corners, rotation: 0, clahe: false, autoLevels: true } });
  draftWrite = draftWrite.then(() => persistDraft(info)).catch((error: unknown) => {
    // Losing the draft only matters after a refresh; don't interrupt review.
    console.warn('[draft] could not be saved', error);
  });
}

async function persistDraft(info: ScanInfo): Promise<void> {
  const cv = getCvClient();
  const full = frameQuad(info.width, info.height);
  // A full-frame "unwarp" is an exact copy of the cached image.
  const blended = await cv.render({ source: 'result', corners: full, rotation: 0, clahe: false, format: 'image/png' });
  const reference = await cv.render({ source: 'reference', corners: full, rotation: 0, clahe: false, format: 'image/png' });
  if (current?.info !== info) return; // discarded or replaced meanwhile
  await saveDraft({
    version: 1,
    blended: blended.blob,
    reference: reference.blob,
    info,
    edits: latestEdits ?? { corners: info.corners, rotation: 0, clahe: false, autoLevels: true },
    savedAt: Date.now(),
  });
}

/** Records the latest edits (persisted to the draft). */
export function updateEdits(edits: Edits): void {
  latestEdits = edits;
  draftWrite = draftWrite.then(() => saveDraftEdits(edits)).catch(() => undefined);
}

/** Restores the stored draft into the worker and session, if there is one. */
export async function restoreDraft(): Promise<ScanResult | undefined> {
  if (current) return current;
  const draft = await loadDraft();
  if (!draft) return undefined;
  const [blended, reference] = await Promise.all([createImageBitmap(draft.blended), createImageBitmap(draft.reference)]);
  await getCvClient().loadResult(blended, reference);
  // A new result may have arrived while loading (read via the getter: the
  // variable changes across the awaits above).
  const arrived = getScanResult();
  if (arrived) return arrived;
  publish({ info: draft.info, initialEdits: { ...draft.edits, autoLevels: draft.edits.autoLevels ?? true } });
  return getScanResult();
}

/** Drops the scan everywhere (Retake). */
export async function discardScan(): Promise<void> {
  publish(undefined);
  await Promise.all([getCvClient().reset(), draftWrite.then(clearDraft)]);
}

/**
 * Re-caches the stored draft in the worker (after the worker's copy was
 * dropped, e.g. by opening Capture). Returns false if there's no draft.
 */
export async function reloadIntoWorker(): Promise<boolean> {
  await draftWrite;
  const draft = await loadDraft();
  if (!draft) return false;
  const [blended, reference] = await Promise.all([createImageBitmap(draft.blended), createImageBitmap(draft.reference)]);
  await getCvClient().loadResult(blended, reference);
  return true;
}
