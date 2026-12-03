/**
 * Keeps `--app-height` on the root element equal to the window's visible
 * height. `100dvh` isn't always that: on a Galaxy Z Flip7 (an installed app,
 * edge-to-edge Android) it came out taller than the screen, so the
 * full-screen camera scrolled and the sticky navigation bar covered the
 * capture button. `innerHeight` is what the browser actually lays out in.
 */
export function trackAppHeight(win: Window = window): () => void {
  const root = win.document.documentElement;
  const update = (): void => {
    root.style.setProperty('--app-height', `${String(win.innerHeight)}px`);
  };
  update();
  win.addEventListener('resize', update);
  win.addEventListener('orientationchange', update);
  return () => {
    win.removeEventListener('resize', update);
    win.removeEventListener('orientationchange', update);
  };
}
