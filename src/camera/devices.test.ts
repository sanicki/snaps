import { describe, expect, it } from 'vitest';
import { lensLabel, pickDefaultCamera, rearCameras, type CameraInfo } from './devices.ts';

const ios: CameraInfo[] = [
  { deviceId: 'f', label: 'Front Camera' },
  { deviceId: 'triple', label: 'Back Triple Camera' },
  { deviceId: 'dual', label: 'Back Dual Wide Camera' },
  { deviceId: 'uw', label: 'Back Ultra Wide Camera' },
  { deviceId: 'main', label: 'Back Camera' },
  { deviceId: 'tele', label: 'Back Telephoto Camera' },
];

const android: CameraInfo[] = [
  { deviceId: 'a0', label: 'camera2 0, facing back' },
  { deviceId: 'a1', label: 'camera2 1, facing front' },
  { deviceId: 'a2', label: 'camera2 2, facing back' },
];

describe('camera selection', () => {
  it('picks the main wide camera on iOS', () => {
    expect(pickDefaultCamera(ios)?.deviceId).toBe('main');
  });

  it('picks the first rear camera on Android', () => {
    expect(pickDefaultCamera(android)?.deviceId).toBe('a0');
    expect(rearCameras(android).map((c) => c.deviceId)).toEqual(['a0', 'a2']);
  });

  it('picks camera 0 on Android even when another rear camera is listed first', () => {
    const reordered: CameraInfo[] = [
      { deviceId: 'b2', label: 'camera 2, facing back' },
      { deviceId: 'b1', label: 'camera 1, facing front' },
      { deviceId: 'b0', label: 'camera 0, facing back' },
    ];
    expect(pickDefaultCamera(reordered)?.deviceId).toBe('b0');
    // Even if the browser opened camera 2 for facingMode: 'environment'.
    expect(pickDefaultCamera(reordered, { current: 'b2' })?.deviceId).toBe('b0');
    expect(pickDefaultCamera([android[2]!, android[0]!])?.deviceId).toBe('a0');
  });

  it('prefers a remembered choice that still exists', () => {
    expect(pickDefaultCamera(ios, { remembered: 'uw' })?.deviceId).toBe('uw');
    expect(pickDefaultCamera(ios, { remembered: 'gone' })?.deviceId).toBe('main');
  });

  it('falls back to the camera the browser chose, then the first', () => {
    const webcams: CameraInfo[] = [
      { deviceId: 'w1', label: 'HD Webcam' },
      { deviceId: 'w2', label: 'Ultra Wide Webcam' },
    ];
    expect(pickDefaultCamera(webcams)?.deviceId).toBe('w1');
    const unlabeled: CameraInfo[] = [
      { deviceId: 'x', label: '' },
      { deviceId: 'y', label: '' },
    ];
    expect(pickDefaultCamera(unlabeled, { current: 'y' })?.deviceId).toBe('x');
    expect(pickDefaultCamera([])).toBeUndefined();
  });

  it('labels lenses briefly', () => {
    expect(lensLabel(ios[4]!, 0)).toBe('Main (wide)');
    expect(lensLabel(ios[3]!, 0)).toBe('Ultra Wide');
    expect(lensLabel({ deviceId: 'z', label: '' }, 2)).toBe('Camera 3');
    expect(lensLabel(android[0]!, 0)).toBe('Camera 0 (main)');
    expect(lensLabel({ deviceId: 'b2', label: 'camera 2, facing back' }, 1)).toBe('Camera 2');
  });
});
