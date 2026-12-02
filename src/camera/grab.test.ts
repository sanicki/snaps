import { describe, expect, it } from 'vitest';
import { maxPhotoSettings } from './grab.ts';

describe('photo resolution', () => {
  it('asks takePhoto for the largest supported photo', () => {
    expect(maxPhotoSettings({ imageWidth: { min: 640, max: 4032 }, imageHeight: { min: 480, max: 3024 } })).toEqual({
      imageWidth: 4032,
      imageHeight: 3024,
    });
  });

  it('leaves settings to the browser when capabilities are unknown', () => {
    expect(maxPhotoSettings(undefined)).toBeUndefined();
    expect(maxPhotoSettings({ imageWidth: { max: 4032 } })).toBeUndefined();
  });
});
