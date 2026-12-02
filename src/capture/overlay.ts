/**
 * Draws the live overlay on a canvas laid over the video: the photo outline,
 * PhotoScan-style dots on the photo, and the fixed center circle. Colors are
 * fixed white-on-black so the marks keep 3:1 contrast over any camera image;
 * state is shown by shape (dashed/solid, ring/filled), not color.
 */
import type { Point, Quad } from '../cv/geometry.ts';
import { HIT_RADIUS } from './guidance.ts';

export interface OverlayModel {
  readonly quad: Quad | undefined;
  readonly stable: boolean;
  readonly framesCaptured: number;
  readonly dots: Quad | undefined;
  readonly capturedDots: readonly boolean[];
  readonly onDot: number | undefined;
}

/** Where the video content sits inside its element (object-fit: contain). */
export function contentRect(
  boxWidth: number,
  boxHeight: number,
  videoWidth: number,
  videoHeight: number,
): { x: number; y: number; width: number; height: number } {
  if (!videoWidth || !videoHeight) return { x: 0, y: 0, width: boxWidth, height: boxHeight };
  const scale = Math.min(boxWidth / videoWidth, boxHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height };
}

function strokeTwice(ctx: CanvasRenderingContext2D, width: number): void {
  ctx.strokeStyle = 'rgb(0 0 0 / 0.7)';
  ctx.lineWidth = width + 3;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = width;
  ctx.stroke();
}

function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach((q, i) => {
    if (i === 0) ctx.moveTo(q.x, q.y);
    else ctx.lineTo(q.x, q.y);
  });
  ctx.closePath();
}

export function drawOverlay(canvas: HTMLCanvasElement, video: HTMLVideoElement, model: OverlayModel): void {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const r = contentRect(w, h, video.videoWidth, video.videoHeight);
  const map = (p: Point): Point => ({ x: r.x + p.x * r.width, y: r.y + p.y * r.height });
  ctx.lineJoin = 'round';

  const dotPhase = model.framesCaptured > 0 && model.dots !== undefined;

  if (model.quad) {
    polygon(ctx, model.quad.map(map));
    // Before frame 1 the outline shows detection (dashed until still); after,
    // it's a light hint of where the tracked photo is.
    ctx.setLineDash(dotPhase ? [6, 6] : model.stable ? [] : [10, 6]);
    strokeTwice(ctx, dotPhase ? 2 : model.stable ? 4 : 3);
    ctx.setLineDash([]);
  }

  if (model.framesCaptured === 0) return;

  // The fixed center circle: move the phone until it covers a dot.
  const unit = Math.min(r.width, r.height);
  const center = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const radius = HIT_RADIUS * unit;
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  if (model.onDot !== undefined) {
    ctx.fillStyle = 'rgb(255 255 255 / 0.35)';
    ctx.fill();
  }
  strokeTwice(ctx, model.onDot !== undefined ? 5 : 3);

  if (!model.dots) return;
  model.dots.forEach((p, i) => {
    if (model.capturedDots[i]) return; // captured dots disappear, as in PhotoScan
    const q = map(p);
    ctx.beginPath();
    ctx.arc(q.x, q.y, Math.max(8, unit * 0.022), 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgb(0 0 0 / 0.75)';
    ctx.lineWidth = 3;
    ctx.stroke();
  });
}
