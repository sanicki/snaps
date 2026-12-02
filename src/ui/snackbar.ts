/**
 * One snackbar at a time (MD3). Messages are also announced in the live
 * region. A snackbar with an action stays until it's used or dismissed if
 * it has focus or the pointer is over it, so there's always time to act.
 */
import { useEffect, useState } from 'preact/hooks';
import { announce } from './announcer.ts';

export interface SnackbarAction {
  readonly label: string;
  readonly run: () => void;
}

export interface SnackbarMessage {
  readonly id: number;
  readonly text: string;
  readonly action?: SnackbarAction;
  /** Auto-dismiss delay; default 10 s (6 s without an action). */
  readonly durationMs: number;
}

type Listener = (message: SnackbarMessage | undefined) => void;
const listeners = new Set<Listener>();
let current: SnackbarMessage | undefined;
let nextId = 1;

function publish(message: SnackbarMessage | undefined): void {
  current = message;
  for (const l of listeners) l(message);
}

export function showSnackbar(text: string, action?: SnackbarAction): void {
  const base = { id: nextId++, text, durationMs: action ? 10_000 : 6_000 };
  publish(action ? { ...base, action } : base);
  announce(action ? `${text}. ${action.label} is available.` : text);
}

export function dismissSnackbar(id?: number): void {
  if (id === undefined || current?.id === id) publish(undefined);
}

export function useSnackbar(): SnackbarMessage | undefined {
  const [value, setValue] = useState(current);
  useEffect(() => {
    listeners.add(setValue);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
