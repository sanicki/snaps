import { describe, expect, it } from 'vitest';
import { trackAppHeight } from './app-height.ts';

/** Just enough of a window: innerHeight, events and a root style. */
function fakeWindow(innerHeight: number) {
  const props = new Map<string, string>();
  const target = new EventTarget();
  const win = {
    innerHeight,
    document: { documentElement: { style: { setProperty: (k: string, v: string) => props.set(k, v) } } },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  return { win, props, fire: (type: string) => target.dispatchEvent(new Event(type)) };
}

describe('trackAppHeight', () => {
  it('sets --app-height from innerHeight and follows resizes until stopped', () => {
    const { win, props, fire } = fakeWindow(780);
    const stop = trackAppHeight(win as unknown as Window);
    expect(props.get('--app-height')).toBe('780px');
    win.innerHeight = 700;
    fire('resize');
    expect(props.get('--app-height')).toBe('700px');
    stop();
    win.innerHeight = 600;
    fire('resize');
    expect(props.get('--app-height')).toBe('700px');
  });
});
