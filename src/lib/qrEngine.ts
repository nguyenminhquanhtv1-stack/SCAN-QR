import jsQR from 'jsqr';

interface DetectedBarcode {
  rawValue: string;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => NativeBarcodeDetector;

const PREFERRED_NATIVE_FORMATS = [
  'qr_code',
  'code_128',
  'code_39',
  'code_93',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'itf',
  'data_matrix',
];

export function createNativeBarcodeDetector(): NativeBarcodeDetector | null {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Ctor) return null;
    return new Ctor({ formats: PREFERRED_NATIVE_FORMATS });
  } catch {
    try {
      const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      return Ctor ? new Ctor() : null;
    } catch {
      return null;
    }
  }
}

export function isNativeBarcodeDetectorAvailable(): boolean {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window;
}

/**
 * Enhances grayscale contrast in-place on ImageData so washed-out LCD screens,
 * glare, and gray spreadsheet gridlines turn crisp black/white for QR decoding.
 */
function boostContrast(imageData: ImageData): ImageData {
  const data = imageData.data;
  let min = 255;
  let max = 0;
  // Sample luminance range quickly
  for (let i = 0; i < data.length; i += 16) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }
  const span = Math.max(max - min, 24);
  const mid = min + span * 0.52;

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    // Adaptive contrast stretch around midpoint (keeps anti-aliasing for jsQR)
    let v = ((lum - min) / span) * 255;
    if (lum < mid - span * 0.08) v = Math.max(0, v * 0.55);
    else if (lum > mid + span * 0.08) v = Math.min(255, v * 1.15 + 30);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
  return imageData;
}

/**
 * Draws a region of `source` onto `canvas` surrounded by a solid white quiet-zone border.
 * Crucial for QR codes inside Google Sheets/Excel cells where dark gridlines touch the QR edges!
 */
function drawRegionWithQuietZone(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  targetSize: number,
  padPx: number
): ImageData | null {
  const scale = Math.min(1, targetSize / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const cw = dw + padPx * 2;
  const ch = dh + padPx * 2;

  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(source, sx, sy, sw, sh, padPx, padPx, dw, dh);

  try {
    return ctx.getImageData(0, 0, cw, ch);
  } catch {
    return null;
  }
}

export interface DecodeResult {
  code: string;
  engine: 'native' | 'jsqr';
}

/**
 * Multi-pass Zalo-style decoder for live <video> frames.
 * Alternates secondary passes across frame ticks to keep phone frame rates buttery smooth.
 */
export async function decodeVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  detector: NativeBarcodeDetector | null,
  tick: number
): Promise<DecodeResult | null> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  // Pass 1: Hardware GPU BarcodeDetector (reads QR + 1D barcodes instantaneously)
  if (detector) {
    try {
      const hits = await detector.detect(video);
      if (hits && hits.length > 0 && hits[0].rawValue?.trim()) {
        return { code: hits[0].rawValue.trim(), engine: 'native' };
      }
    } catch {
      // fall through to jsQR
    }
  }

  // Pass 2: Tight center crop WITH artificial white quiet zone (ideal for Google Sheets / tight QRs!)
  const mode = tick % 4;
  if (mode === 0) {
    const size = Math.min(vw, vh) * 0.56;
    const sx = (vw - size) / 2;
    const sy = (vh - size) / 2;
    const imgData = drawRegionWithQuietZone(video, sx, sy, size, size, canvas, ctx, 560, 32);
    if (imgData) {
      const hit = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (hit?.data?.trim()) return { code: hit.data.trim(), engine: 'jsqr' };
    }
  } else if (mode === 1) {
    // Pass 3: Tight center crop WITH white quiet zone + contrast boost (beats LCD glare!)
    const size = Math.min(vw, vh) * 0.42;
    const sx = (vw - size) / 2;
    const sy = (vh - size) / 2;
    const imgData = drawRegionWithQuietZone(video, sx, sy, size, size, canvas, ctx, 520, 32);
    if (imgData) {
      boostContrast(imgData);
      const hit = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (hit?.data?.trim()) return { code: hit.data.trim(), engine: 'jsqr' };
    }
  } else if (mode === 2) {
    // Pass 4: Wide center crop (78%) with white padding
    const sw = vw * 0.78;
    const sh = vh * 0.78;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const imgData = drawRegionWithQuietZone(video, sx, sy, sw, sh, canvas, ctx, 720, 28);
    if (imgData) {
      const hit = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (hit?.data?.trim()) return { code: hit.data.trim(), engine: 'jsqr' };
    }
  } else {
    // Pass 5: Full frame downscaled with white padding (catches off-center QR codes)
    const imgData = drawRegionWithQuietZone(video, 0, 0, vw, vh, canvas, ctx, 840, 20);
    if (imgData) {
      boostContrast(imgData);
      const hit = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (hit?.data?.trim()) return { code: hit.data.trim(), engine: 'jsqr' };
    }
  }

  return null;
}

/**
 * Multi-pass decoder for uploaded images / phone photos.
 */
export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const detector = createNativeBarcodeDetector();

  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let width = 0;
  let height = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
    }
  } catch {
    bitmap = null;
  }

  if (!bitmap) {
    const objectUrl = URL.createObjectURL(file);
    try {
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Không đọc được ảnh'));
        img.src = objectUrl;
      });
      width = imgEl.naturalWidth || imgEl.width;
      height = imgEl.naturalHeight || imgEl.height;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const source: CanvasImageSource = bitmap || imgEl!;

  if (detector && bitmap) {
    try {
      const hits = await detector.detect(bitmap);
      if (hits && hits.length > 0 && hits[0].rawValue?.trim()) {
        bitmap.close();
        return hits[0].rawValue.trim();
      }
    } catch {
      // continue to jsQR
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !width || !height) {
    bitmap?.close();
    return null;
  }

  const regions: Array<[number, number, number, number, number, boolean]> = [
    // [sx, sy, sw, sh, targetSize, contrast]
    [0, 0, width, height, 1200, false],
    [0, 0, width, height, 1200, true],
    [width * 0.15, height * 0.15, width * 0.7, height * 0.7, 900, false],
    [width * 0.25, height * 0.25, width * 0.5, height * 0.5, 800, true],
    [width * 0.3, height * 0.3, width * 0.4, height * 0.4, 700, true],
  ];

  for (const [sx, sy, sw, sh, target, doContrast] of regions) {
    const imgData = drawRegionWithQuietZone(source, sx, sy, sw, sh, canvas, ctx, target, 36);
    if (!imgData) continue;
    if (doContrast) boostContrast(imgData);
    const hit = jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (hit?.data?.trim()) {
      bitmap?.close();
      return hit.data.trim();
    }
  }

  bitmap?.close();
  return null;
}
