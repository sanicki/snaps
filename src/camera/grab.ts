/** Grabbing frames from the live video. */

/** Minimal typing for ImageCapture (Chrome on Android; not in TypeScript's DOM lib). */
interface MediaSettingsRange {
  readonly max?: number;
  readonly min?: number;
}

export interface PhotoCapabilitiesLike {
  readonly imageWidth?: MediaSettingsRange;
  readonly imageHeight?: MediaSettingsRange;
}

interface PhotoSettingsLike {
  imageWidth?: number;
  imageHeight?: number;
}

interface ImageCaptureLike {
  takePhoto(settings?: PhotoSettingsLike): Promise<Blob>;
  getPhotoCapabilities?(): Promise<PhotoCapabilitiesLike>;
}
type ImageCaptureCtor = new (track: MediaStreamTrack) => ImageCaptureLike;

function imageCaptureCtor(): ImageCaptureCtor | undefined {
  return (globalThis as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
}

export type GrabMethod = 'takePhoto' | 'video-frame';

/** Captures below this many pixels are flagged as low resolution (results will be soft). */
export const LOW_RESOLUTION_PIXELS = 3_000_000;

/**
 * Settings asking takePhoto for the camera's largest photo. Without them,
 * some Android devices return a photo at the video stream's size.
 */
export function maxPhotoSettings(caps: PhotoCapabilitiesLike | undefined): PhotoSettingsLike | undefined {
  const w = caps?.imageWidth?.max;
  const h = caps?.imageHeight?.max;
  return w && h ? { imageWidth: w, imageHeight: h } : undefined;
}

export interface GrabbedFrame {
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
  readonly method: GrabMethod;
}

/**
 * Full-resolution capture frames. Uses ImageCapture.takePhoto() where it
 * exists (higher resolution than the video stream on Android), otherwise
 * draws the current video frame at the stream's full resolution. Once
 * takePhoto fails, the grabber sticks to video frames so every frame of a
 * scan comes from the same source and size.
 */
export class FrameGrabber {
  private method: GrabMethod | undefined;
  private canvas: HTMLCanvasElement | undefined;
  private capture: { track: MediaStreamTrack; ic: ImageCaptureLike; settings: PhotoSettingsLike | undefined } | undefined;

  /** Forget the method chosen for the previous scan. */
  reset(): void {
    this.method = undefined;
  }

  /** One ImageCapture per track, with the maximum photo size looked up once. */
  private async imageCapture(Ctor: ImageCaptureCtor, track: MediaStreamTrack): Promise<{ ic: ImageCaptureLike; settings: PhotoSettingsLike | undefined }> {
    if (this.capture?.track !== track) {
      const ic = new Ctor(track);
      const caps = await ic.getPhotoCapabilities?.().catch(() => undefined);
      this.capture = { track, ic, settings: maxPhotoSettings(caps) };
    }
    return this.capture;
  }

  async grab(video: HTMLVideoElement, track: MediaStreamTrack | undefined): Promise<GrabbedFrame> {
    const Ctor = imageCaptureCtor();
    if (this.method !== 'video-frame' && Ctor && track) {
      try {
        const { ic, settings } = await this.imageCapture(Ctor, track);
        const blob = await ic.takePhoto(settings);
        const bitmap = await createImageBitmap(blob);
        // A "photo" smaller than the video picture helps nobody: use video frames instead.
        if (this.method === undefined && bitmap.width * bitmap.height < video.videoWidth * video.videoHeight) {
          bitmap.close();
          throw new Error('takePhoto returned less than the video stream');
        }
        this.method = 'takePhoto';
        return { bitmap, width: bitmap.width, height: bitmap.height, method: 'takePhoto' };
      } catch {
        if (this.method === 'takePhoto') throw new Error('Taking the photo failed. Try again.');
        // First failure: fall back to video frames for the rest of the scan.
      }
    }
    this.method = 'video-frame';
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('The camera has no picture yet.');
    this.canvas ??= document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is unavailable');
    ctx.drawImage(video, 0, 0, width, height);
    const bitmap = await createImageBitmap(this.canvas);
    // Release the canvas memory between captures (it can be 4K).
    this.canvas.width = this.canvas.height = 1;
    return { bitmap, width, height, method: 'video-frame' };
  }
}

/** Small frames for live detection, scaled to fit `maxEdge`. */
export class PreviewGrabber {
  private readonly canvas = document.createElement('canvas');

  async grab(video: HTMLVideoElement, maxEdge = 640): Promise<ImageBitmap | undefined> {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return undefined;
    const scale = Math.min(1, maxEdge / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, w, h);
    return createImageBitmap(this.canvas);
  }
}
