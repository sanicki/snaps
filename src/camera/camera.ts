/** getUserMedia wrappers for the rear camera. */
import type { CameraInfo } from './devices.ts';

/** High ideal resolution; browsers fall back to the best the lens supports. */
const IDEAL = { width: { ideal: 3840 }, height: { ideal: 2160 } };

export async function openCamera(deviceId?: string): Promise<MediaStream> {
  const video: MediaTrackConstraints = deviceId
    ? { ...IDEAL, deviceId: { exact: deviceId } }
    : { ...IDEAL, facingMode: { ideal: 'environment' } };
  return navigator.mediaDevices.getUserMedia({ audio: false, video });
}

/** Video inputs. Labels are empty until camera permission has been granted. */
export async function listCameras(): Promise<CameraInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'videoinput')
    .map((d) => ({ deviceId: d.deviceId, label: d.label }));
}

export function stopStream(stream: MediaStream | undefined): void {
  stream?.getTracks().forEach((t) => {
    t.stop();
  });
}

export function cameraSupported(): boolean {
  // mediaDevices is undefined outside secure contexts, whatever the DOM types say.
  const devices = (navigator as Partial<Navigator>).mediaDevices;
  return typeof devices?.getUserMedia === 'function';
}

/** True when the browser reports camera permission as already granted. */
export async function cameraPermissionGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'camera' });
    return status.state === 'granted';
  } catch {
    return false; // Not queryable (e.g. older Safari): ask with a button.
  }
}

/** A user-facing explanation for a getUserMedia failure. */
export function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
      return 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No suitable camera was found on this device.';
    case 'NotReadableError':
      return 'The camera is in use by another app. Close it and try again.';
    case 'SecurityError':
      return 'The camera needs a secure (HTTPS) connection.';
    default:
      return 'The camera could not be started.';
  }
}
