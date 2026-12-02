import { useRef, useState } from 'preact/hooks';

interface CompareSliderProps {
  readonly beforeUrl: string;
  readonly afterUrl: string;
  readonly width: number;
  readonly height: number;
}

function clamp(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v)));
}

/**
 * Before/after comparison: frame 1 on the left of the divider, the
 * glare-free result on the right. The divider is an ARIA slider: arrow keys
 * move it 5%, Page Up/Down 20%, Home/End to the ends; it can also be dragged
 * or the image tapped.
 */
export function CompareSlider({ beforeUrl, afterUrl, width, height }: CompareSliderProps) {
  const [value, setValue] = useState(50);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const fromPointer = (clientX: number): void => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (rect?.width) setValue(clamp(((clientX - rect.left) / rect.width) * 100));
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    const steps: Record<string, number> = {
      ArrowLeft: -5,
      ArrowDown: -5,
      ArrowRight: 5,
      ArrowUp: 5,
      PageDown: -20,
      PageUp: 20,
    };
    if (e.key === 'Home') setValue(0);
    else if (e.key === 'End') setValue(100);
    else if (e.key in steps) setValue((v) => clamp(v + (steps[e.key] ?? 0)));
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={stageRef}
      class="compare"
      style={{ aspectRatio: `${String(width)} / ${String(height)}` }}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        fromPointer(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging.current) fromPointer(e.clientX);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
    >
      <img src={afterUrl} alt="Glare-free result" class="compare__image" draggable={false} data-testid="review-result" />
      <img
        src={beforeUrl}
        alt="Original first frame"
        class="compare__image compare__image--before"
        style={{ clipPath: `inset(0 ${String(100 - value)}% 0 0)` }}
        draggable={false}
      />
      <span class="compare__tag compare__tag--before label-medium" aria-hidden="true">
        Before
      </span>
      <span class="compare__tag compare__tag--after label-medium" aria-hidden="true">
        After
      </span>
      <div
        role="slider"
        tabIndex={0}
        class="compare__divider"
        style={{ left: `${String(value)}%` }}
        aria-label="Before and after comparison"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${String(value)}% original on the left, ${String(100 - value)}% glare-free on the right`}
        data-testid="compare-slider"
        onKeyDown={onKeyDown}
      >
        <span class="compare__knob" aria-hidden="true">
          <svg viewBox="0 0 24 24" class="icon">
            <path d="M8 6 2 12l6 6V6Zm8 0v12l6-6-6-6Z" />
          </svg>
        </span>
      </div>
    </div>
  );
}
