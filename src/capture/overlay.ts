/**
 * Draws the live overlay (print outline, targets, reticle) on a canvas
 * laid over the video. Colors are fixed white-on-black so the marks keep
 * 3:1 contrast over any camera image; state is shown by shape, not color.
 */
import type { Point, Quad } from '../cv/geometry.ts';
import { TARGETS } from './guidance.ts';

export interface OverlayModel {
  readonly quad: Quad | undefined;
  readonly stable: boolean;
  readonly framesCaptured: number;
  readonly reticle: Point | undefined;
  readonly onTarget: boolean;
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

  if (model.quad) {
    ctx.beginPath();
    model.quad.forEach((p, i) => {
      const q = map(p);
      if (i === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    });
    ctx.closePath();
    ctx.setLineDash(model.stable ? [] : [10, 6]);
    strokeTwice(ctx, model.stable ? 4 : 3);
    ctx.setLineDash([]);
  }

  if (model.framesCaptured < 1 || model.framesCaptured > TARGETS.length) return;
  // Targets and reticle use the same scale: offsets relative to the shorter side.
  const unit = Math.min(r.width, r.height);
  const center = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const at = (o: Point): Point => ({ x: center.x + o.x * unit * 2, y: center.y + o.y * unit * 2 });
  TARGETS.forEach((target, i) => {
    const p = at(target.offset);
    const done = i < model.framesCaptured - 1;
    const current = i === model.framesCaptured - 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, current ? 20 : 12, 0, Math.PI * 2);
    if (done) {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = 'rgb(0 0 0 / 0.7)';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.setLineDash(current ? [] : [4, 4]);
      strokeTwice(ctx, current ? 3 : 2);
      ctx.setLineDash([]);
    }
  });

  if (model.reticle) {
    const p = at(model.reticle);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
    if (model.onTarget) {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    strokeTwice(ctx, 2);
    ctx.beginPath();
    ctx.moveTo(p.x - 18, p.y);
    ctx.lineTo(p.x + 18, p.y);
    ctx.moveTo(p.x, p.y - 18);
    ctx.lineTo(p.x, p.y + 18);
    strokeTwice(ctx, 2);
  }
}
