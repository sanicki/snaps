/**
 * The scan currently being captured or reviewed. In-memory only: the
 * worker holds the pixels; this holds what the UI needs to show them.
 */
import { useEffect, useState } from 'preact/hooks';
import type { ProcessedResponse } from '../cv/protocol.ts';

export interface ScanResult {
  readonly processed: ProcessedResponse;
  /** Frames captured (including any the pipeline rejected). */
  readonly frameCount: number;
  readonly capturedAt: number;
}

type Listener = (result: ScanResult | undefined) => void;
const listeners = new Set<Listener>();
let current: ScanResult | undefined;

export function getScanResult(): ScanResult | undefined {
  return current;
}

export function setScanResult(result: ScanResult | undefined): void {
  current = result;
  for (const l of listeners) l(result);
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
