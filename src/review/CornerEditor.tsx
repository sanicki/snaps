import { useEffect, useRef, useState } from 'preact/hooks';
import type { Point, Quad } from '../cv/geometry.ts';
import { CORNER_NAMES, keyDelta, moveCorner, nudgeCorner, positionText, stepFor, type CornerIndex } from './corners.ts';

interface CornerEditorProps {
  /** Full blended frame (any display resolution). */
  readonly imageUrl: string;
  /** Working resolution: the coordinate space of `corners`. */
  readonly width: number;
  readonly height: number;
  readonly corners: Quad;
  readonly onChange: (corners: Quad) => void;
}

const LOUPE_SIZE = 120;
const LOUPE_ZOOM = 3;
const INDICES: readonly CornerIndex[] = [0, 1, 2, 3];

/**
 * Four corner handles over the blended frame. Each handle is a focusable
 * slider-like control: drag it, or use arrow keys (1px at output scale,
 * Shift for 10px). A magnifier shows the area under the handle while it
 * moves, so the corner can be placed precisely under a finger.
 */
export function CornerEditor({ imageUrl, width, height, corners, onChange }: CornerEditorProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState<CornerIndex | undefined>();
  const dragging = useRef<CornerIndex | undefined>(undefined);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Draw the loupe whenever the active corner moves.
  useEffect(() => {
    const canvas = loupeRef.current;
    const img = imgRef.current;
    if (active === undefined || !canvas || !img?.complete || !img.naturalWidth) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = LOUPE_SIZE * dpr;
    canvas.height = LOUPE_SIZE * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const corner = corners[active];
    // Source region in the image's own pixels, LOUPE_ZOOM× the displayed scale.
    const displayScale = img.clientWidth / width;
    const naturalPerWorking = img.naturalWidth / width;
    const span = (LOUPE_SIZE / (displayScale * LOUPE_ZOOM)) * naturalPerWorking;
    const cx = corner.x * naturalPerWorking;
    const cy = corner.y * naturalPerWorking;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, cx - span / 2, cy - span / 2, span, span, 0, 0, LOUPE_SIZE, LOUPE_SIZE);
    // Crosshair (white over black for contrast on any image).
    const m = LOUPE_SIZE / 2;
    for (const [color, w] of [['rgb(0 0 0 / 0.8)', 3], ['#ffffff', 1.5]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(m, m - 16);
      ctx.lineTo(m, m + 16);
      ctx.moveTo(m - 16, m);
      ctx.lineTo(m + 16, m);
      ctx.stroke();
    }
  }, [active, corners, width]);

  const toWorking = (clientX: number, clientY: number): Point | undefined => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect?.width) return undefined;
    return { x: ((clientX - rect.left) / rect.width) * width, y: ((clientY - rect.top) / rect.height) * height };
  };

  const showLoupeBriefly = (index: CornerIndex): void => {
    setActive(index);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (dragging.current === undefined) setActive(undefined);
    }, 900);
  };

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );

  const pct = (p: Point): { left: string; top: string } => ({
    left: `${String((p.x / width) * 100)}%`,
    top: `${String((p.y / height) * 100)}%`,
  });

  const activeCorner = active === undefined ? undefined : corners[active];
  // Keep the loupe off the finger: above the corner, or below near the top edge.
  const loupeBelow = activeCorner ? activeCorner.y / height < 0.3 : false;

  return (
    <div class="corner-editor" ref={boxRef}>
      {/* Review shows a short visible hint; the keyboard details are for screen readers. */}
      <p id="corner-help" class="visually-hidden">
        Drag a corner onto the photo's edge, or use the arrow keys (Shift moves 10 pixels).
      </p>
      <div
        class="corner-editor__stage"
        style={{ aspectRatio: `${String(width)} / ${String(height)}`, '--aspect': String(width / height) }}
      >
        <img
          ref={imgRef}
          src={imageUrl}
          alt="The blended frame before cropping"
          class="corner-editor__image no-callout"
          draggable={false}
          onContextMenu={(e) => {
            e.preventDefault();
          }}
        />
        <svg class="corner-editor__outline" viewBox={`0 0 ${String(width)} ${String(height)}`} preserveAspectRatio="none" aria-hidden="true">
          <polygon points={corners.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')} class="corner-editor__shade" />
          <polygon points={corners.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')} class="corner-editor__line-under" />
          <polygon points={corners.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')} class="corner-editor__line" />
        </svg>
        {INDICES.map((i) => {
          const corner = corners[i];
          return (
            <div
              key={i}
              role="slider"
              tabIndex={0}
              class={active === i ? 'corner-handle corner-handle--active' : 'corner-handle'}
              style={pct(corner)}
              aria-label={CORNER_NAMES[i]}
              aria-describedby="corner-help"
              aria-valuemin={0}
              aria-valuemax={width}
              aria-valuenow={Math.round(corner.x)}
              aria-valuetext={positionText(corner, width, height)}
              data-testid={`corner-${String(i)}`}
              onKeyDown={(e) => {
                const delta = keyDelta(e.key);
                if (!delta) return;
                e.preventDefault();
                onChange(nudgeCorner(corners, i, delta, stepFor(e.shiftKey), width, height));
                showLoupeBriefly(i);
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                // Focus so arrow keys work next, without the keyboard focus ring.
                e.currentTarget.focus({ focusVisible: false });
                dragging.current = i;
                setActive(i);
              }}
              onPointerMove={(e) => {
                if (dragging.current !== i) return;
                const p = toWorking(e.clientX, e.clientY);
                if (p) onChange(moveCorner(corners, i, p, width, height));
              }}
              onPointerUp={() => {
                dragging.current = undefined;
                setActive(undefined);
              }}
              onPointerCancel={() => {
                dragging.current = undefined;
                setActive(undefined);
              }}
            >
              <span class="corner-handle__dot" />
            </div>
          );
        })}
        {activeCorner && (
          <canvas
            ref={loupeRef}
            class={loupeBelow ? 'loupe loupe--below' : 'loupe'}
            style={{ ...pct(activeCorner), width: `${String(LOUPE_SIZE)}px`, height: `${String(LOUPE_SIZE)}px` }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
}
