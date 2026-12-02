/**
 * Choosing among rear cameras. Phones with several rear lenses expose each
 * as a video input; labels only appear after camera permission is granted.
 */

export interface CameraInfo {
  readonly deviceId: string;
  readonly label: string;
}

const FRONT = /\b(front|user|facetime|selfie)\b/i;
const BACK = /\b(back|rear|environment)\b/i;
// Lenses that aren't the main wide camera. "Dual"/"Triple" are iOS virtual
// cameras that switch lenses on their own, which breaks frame-to-frame
// alignment, so they're deprioritized too.
const SECONDARY = /\b(ultra|tele(photo)?|macro|depth|dual|triple|wide angle|0\.5x|2x|3x|5x)\b/i;

export function isRearCamera(camera: CameraInfo): boolean {
  if (FRONT.test(camera.label)) return false;
  return BACK.test(camera.label);
}

/** Rear cameras when labels say so; otherwise every non-front camera. */
export function rearCameras(cameras: readonly CameraInfo[]): CameraInfo[] {
  const rear = cameras.filter(isRearCamera);
  return rear.length > 0 ? rear : cameras.filter((c) => !FRONT.test(c.label));
}

/**
 * Picks the main wide camera: a remembered choice if it still exists,
 * then a rear camera without a secondary-lens keyword, then the camera the
 * browser chose for `facingMode: 'environment'`, then the first one.
 * Android labels ("camera2 0, facing back") list the main camera first.
 */
export function pickDefaultCamera(
  cameras: readonly CameraInfo[],
  options: { remembered?: string | null; current?: string | null } = {},
): CameraInfo | undefined {
  const byId = (id: string | null | undefined): CameraInfo | undefined =>
    id ? cameras.find((c) => c.deviceId === id) : undefined;
  const remembered = byId(options.remembered);
  if (remembered) return remembered;
  const rear = rearCameras(cameras);
  const main = rear.find((c) => !SECONDARY.test(c.label));
  return main ?? byId(options.current) ?? rear[0] ?? cameras[0];
}

/** A short label for the lens picker. */
export function lensLabel(camera: CameraInfo, index: number): string {
  const label = camera.label.trim();
  if (!label) return `Camera ${String(index + 1)}`;
  const iosLens = /^Back (.+?) Camera$/i.exec(label)?.[1];
  if (iosLens) return iosLens;
  if (/^Back Camera$/i.test(label)) return 'Main (wide)';
  return label;
}
