/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsQR from 'jsqr';

export interface CameraCapabilitiesInfo {
  hasTorch: boolean;
  hasAutoFocus: boolean;
  focusModes: string[];
  hasHardwareZoom: boolean;
  minZoom: number;
  maxZoom: number;
  zoomStep: number;
  activeFocusMode: string;
  actualFacingMode?: string;
}

export interface QrDecodeResult {
  data: string;
  engine:
    | 'barcode-detector'
    | 'jsqr-full'
    | 'jsqr-roi'
    | 'jsqr-contrast'
    | 'jsqr-binarized'
    | 'jsqr-flipped';
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

let cachedBarcodeDetector: NativeBarcodeDetector | null | undefined = undefined;

function getBarcodeDetector(): NativeBarcodeDetector | null {
  if (cachedBarcodeDetector !== undefined) {
    return cachedBarcodeDetector;
  }
  try {
    const DetectorClass = (window as any)?.BarcodeDetector;
    if (typeof DetectorClass === 'function') {
      const detector = new DetectorClass({ formats: ['qr_code'] }) as NativeBarcodeDetector;
      cachedBarcodeDetector = detector;
      return detector;
    }
  } catch {
    // Browser does not support BarcodeDetector or qr_code format
  }
  cachedBarcodeDetector = null;
  return null;
}

/**
 * Inspects active camera MediaStreamTrack capabilities and automatically enables
 * continuous auto-focus, exposure, and white balance where supported by the device lens.
 * Should be called AFTER video.play() resolves so mobile/webcam drivers accept constraints.
 */
export async function applyAutoFocusAndCameraCapabilities(
  track: MediaStreamTrack | undefined
): Promise<CameraCapabilitiesInfo> {
  const defaultInfo: CameraCapabilitiesInfo = {
    hasTorch: false,
    hasAutoFocus: false,
    focusModes: [],
    hasHardwareZoom: false,
    minZoom: 1,
    maxZoom: 3,
    zoomStep: 0.25,
    activeFocusMode: 'auto'
  };

  if (!track || track.readyState !== 'live') return defaultInfo;

  try {
    const caps = (typeof track.getCapabilities === 'function'
      ? track.getCapabilities()
      : {}) as Record<string, any>;
    const settings = (typeof track.getSettings === 'function'
      ? track.getSettings()
      : {}) as Record<string, any>;

    const focusModes: string[] = Array.isArray(caps.focusMode) ? caps.focusMode : [];
    const exposureModes: string[] = Array.isArray(caps.exposureMode) ? caps.exposureMode : [];
    const whiteBalanceModes: string[] = Array.isArray(caps.whiteBalanceMode)
      ? caps.whiteBalanceMode
      : [];

    const hasTorch = Boolean(caps.torch);
    const hasAutoFocus = focusModes.length > 0;
    const hasHardwareZoom =
      caps.zoom &&
      typeof caps.zoom.min === 'number' &&
      typeof caps.zoom.max === 'number' &&
      caps.zoom.max > caps.zoom.min;

    const advancedConstraint: Record<string, any> = {};
    let activeFocusMode = 'auto';

    if (focusModes.includes('continuous')) {
      advancedConstraint.focusMode = 'continuous';
      activeFocusMode = 'continuous';
    } else if (focusModes.includes('single-shot')) {
      advancedConstraint.focusMode = 'single-shot';
      activeFocusMode = 'single-shot';
    }

    if (exposureModes.includes('continuous')) {
      advancedConstraint.exposureMode = 'continuous';
    }
    if (whiteBalanceModes.includes('continuous')) {
      advancedConstraint.whiteBalanceMode = 'continuous';
    }

    if (Object.keys(advancedConstraint).length > 0 && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({ advanced: [advancedConstraint] } as any);
      } catch {
        // Fallback: apply focusMode alone if combined exposure/WB constraints fail
        if (advancedConstraint.focusMode) {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: advancedConstraint.focusMode }]
            } as any);
          } catch {
            try {
              await track.applyConstraints({
                focusMode: advancedConstraint.focusMode
              } as any);
            } catch {
              // Ignore driver-specific rejection
            }
          }
        }
      }

      // Double-check if focusMode took effect; some Chromium drivers require top-level focusMode
      if (advancedConstraint.focusMode && typeof track.getSettings === 'function') {
        const afterSettings = track.getSettings() as Record<string, any>;
        if (afterSettings.focusMode !== advancedConstraint.focusMode) {
          try {
            await track.applyConstraints({
              focusMode: advancedConstraint.focusMode
            } as any);
          } catch {
            // Best-effort only
          }
        }
      }
    }

    return {
      hasTorch,
      hasAutoFocus,
      focusModes,
      hasHardwareZoom: Boolean(hasHardwareZoom),
      minZoom: hasHardwareZoom ? Number(caps.zoom.min) : 1,
      maxZoom: hasHardwareZoom ? Math.min(4, Number(caps.zoom.max)) : 3,
      zoomStep: hasHardwareZoom && caps.zoom.step ? Math.max(0.1, Number(caps.zoom.step)) : 0.25,
      activeFocusMode,
      actualFacingMode: typeof settings.facingMode === 'string' ? settings.facingMode : undefined
    };
  } catch {
    return defaultInfo;
  }
}

/**
 * Determines whether a live camera preview should be horizontally mirrored:
 * - Rear/environment cameras on smartphones: NEVER mirror (real-world orientation)
 * - Front/user cameras on smartphones: mirror like a selfie mirror
 * - Desktop/laptop webcams (when facingMode is unspecified): mirror by default
 */
export function shouldMirrorCameraPreview(
  track: MediaStreamTrack | undefined,
  actualFacingMode: string | undefined,
  requestedFacingMode: 'environment' | 'user'
): boolean {
  if (actualFacingMode === 'environment') return false;
  if (actualFacingMode === 'user') return true;
  const label = (track?.label || '').toLowerCase();
  if (/\b(back|rear|environment|belakang|world)\b/i.test(label)) return false;
  if (/\b(front|user|face|facetime|selfie|depan|webcam|integrated)\b/i.test(label)) return true;
  const isMobile =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  return isMobile ? requestedFacingMode === 'user' : true;
}

/**
 * Triggers an immediate lens refocus cycle (tap-to-focus, Auto Focus button, or gentle periodic hunt).
 * Uses `single-shot` pulse (if available) and then restores `continuous` auto-focus.
 */
export async function triggerManualRefocus(
  track: MediaStreamTrack | undefined,
  pointOfInterest?: { x: number; y: number }
): Promise<boolean> {
  if (!track || track.readyState !== 'live' || typeof track.applyConstraints !== 'function') {
    return false;
  }
  try {
    const caps = (typeof track.getCapabilities === 'function'
      ? track.getCapabilities()
      : {}) as Record<string, any>;
    const focusModes: string[] = Array.isArray(caps.focusMode) ? caps.focusMode : [];

    const pulseConstraint: Record<string, any> = {};
    if (focusModes.includes('single-shot')) {
      pulseConstraint.focusMode = 'single-shot';
    } else if (focusModes.includes('continuous')) {
      pulseConstraint.focusMode = 'continuous';
    }

    if (pointOfInterest && caps.pointsOfInterest) {
      pulseConstraint.pointsOfInterest = [
        {
          x: Math.min(1, Math.max(0, pointOfInterest.x)),
          y: Math.min(1, Math.max(0, pointOfInterest.y))
        }
      ];
    }

    if (Object.keys(pulseConstraint).length > 0) {
      try {
        await track.applyConstraints({ advanced: [pulseConstraint] } as any);
      } catch {
        if (pulseConstraint.focusMode) {
          await track.applyConstraints({ focusMode: pulseConstraint.focusMode } as any).catch(() => {});
        }
      }
    }

    // Re-engage continuous auto-focus shortly after single-shot lock so movement stays crisp
    if (focusModes.includes('continuous') && pulseConstraint.focusMode === 'single-shot') {
      window.setTimeout(() => {
        if (track.readyState === 'live') {
          track
            .applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as any)
            .catch(() => {});
        }
      }, 550);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies hardware camera zoom when supported by the lens driver.
 */
export async function applyCameraZoom(
  track: MediaStreamTrack | undefined,
  zoomLevel: number
): Promise<boolean> {
  if (!track || track.readyState !== 'live' || typeof track.applyConstraints !== 'function') {
    return false;
  }
  try {
    const caps = (typeof track.getCapabilities === 'function'
      ? track.getCapabilities()
      : {}) as Record<string, any>;
    if (!caps.zoom) return false;
    const clamped = Math.min(Number(caps.zoom.max), Math.max(Number(caps.zoom.min), zoomLevel));
    await track.applyConstraints({ advanced: [{ zoom: clamped }] } as any);
    return true;
  } catch {
    return false;
  }
}

/**
 * Boosts grayscale contrast in-place on an ImageData buffer with a proper 0..255 midpoint
 * S-curve so printed black/navy QR codes on white paper pop cleanly under glare or low light.
 */
function enhanceContrastForPrintedQr(imageData: ImageData): ImageData {
  const data = imageData.data;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < data.length; i += 16) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  const range = Math.max(24, maxLum - minLum);

  for (let i = 0; i < data.length; i += 4) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    let normalized = ((lum - minLum) / range) * 255;
    // Proper 0..255 midpoint S-curve (darks pulled sharply down, lights pushed cleanly white)
    normalized = normalized < 132 ? normalized * 0.42 : Math.min(255, normalized * 1.32 + 24);
    const val = normalized < 0 ? 0 : normalized > 255 ? 255 : normalized | 0;
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
  }

  return imageData;
}

/**
 * Fast Otsu global binarization for crisp pure black/white QR module recovery
 * on slightly soft, dimly lit, or screen-displayed QR codes.
 */
function binarizeImageDataForQr(imageData: ImageData): ImageData {
  const data = imageData.data;
  const hist = new Uint32Array(256);
  let totalPixels = 0;

  for (let i = 0; i < data.length; i += 16) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[lum]++;
    totalPixels++;
  }

  if (totalPixels === 0) return imageData;

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVariance = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = totalPixels - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVariance) {
      maxVariance = between;
      threshold = t;
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    const val = lum < threshold ? 0 : 255;
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
  }

  return imageData;
}

type JsQrPreprocess = 'none' | 'contrast' | 'otsu';

function tryJsQrOnCanvas(
  canvas: HTMLCanvasElement,
  preprocess: JsQrPreprocess = 'none'
): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 16 || canvas.height < 16) return null;

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (preprocess === 'contrast') {
    enhanceContrastForPrintedQr(imageData);
  } else if (preprocess === 'otsu') {
    binarizeImageDataForQr(imageData);
  }

  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth'
  });
  return decoded?.data?.trim() || null;
}

/**
 * Draws a cropped/scaled region of a video/image/canvas into a reusable canvas,
 * with optional horizontal un-mirroring for webcams that output hardware-mirrored streams.
 */
function drawRegionToCanvas(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  cropFraction: number, // 1.0 = full frame, 0.72 = center 72%
  maxDimension: number,
  targetCanvas?: HTMLCanvasElement,
  flipHorizontal = false
): HTMLCanvasElement {
  const canvas = targetCanvas || document.createElement('canvas');
  const cropW = Math.max(1, Math.round(srcW * cropFraction));
  const cropH = Math.max(1, Math.round(srcH * cropFraction));
  const sx = Math.floor((srcW - cropW) / 2);
  const sy = Math.floor((srcH - cropH) / 2);

  const scale = Math.min(1, maxDimension / Math.max(cropW, cropH));
  const dstW = Math.max(1, Math.round(cropW * scale));
  const dstH = Math.max(1, Math.round(cropH * scale));

  if (canvas.width !== dstW) canvas.width = dstW;
  if (canvas.height !== dstH) canvas.height = dstH;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    if (flipHorizontal) {
      ctx.translate(dstW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, dstW, dstH);
    ctx.restore();
  }
  return canvas;
}

async function tryBarcodeDetectorOnSource(
  source: ImageBitmapSource
): Promise<string | null> {
  const detector = getBarcodeDetector();
  if (!detector) return null;
  try {
    const detections = await detector.detect(source);
    const found = detections?.find(d => d?.rawValue && d.rawValue.trim().length > 0);
    return found?.rawValue?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Fast, high-accuracy live auto-scan QR decoder for continuous video frames.
 * Automatically handles:
 * - Native hardware BarcodeDetector (Chrome/Edge/Android)
 * - Center ROI + Full frame + Contrast-enhanced + Otsu binarized jsQR
 * - Automatic horizontal un-mirroring fallback for hardware-mirrored laptop webcams
 */
export async function decodeQrFromVideoFrame(
  video: HTMLVideoElement,
  options?: {
    digitalZoom?: number;
    deepPass?: boolean;
    workCanvas?: HTMLCanvasElement;
    preferFlipped?: boolean;
    frameTick?: number;
  }
): Promise<QrDecodeResult | null> {
  if (!video || video.readyState < 2) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;

  const digitalZoom = Math.max(1, options?.digitalZoom || 1);
  const deepPass = Boolean(options?.deepPass);
  const preferFlipped = Boolean(options?.preferFlipped);
  const frameTick = options?.frameTick ?? 0;
  const workCanvas = options?.workCanvas || document.createElement('canvas');

  // Pass 0: Native BarcodeDetector directly on live <video> (fastest when non-mirrored)
  if (!preferFlipped) {
    const nativeDirect = await tryBarcodeDetectorOnSource(video);
    if (nativeDirect) {
      return { data: nativeDirect, engine: 'barcode-detector' };
    }
  }

  // Pass 1: Center ROI matching viewfinder + digital zoom
  const roiFraction = Math.min(1, Math.max(0.35, 0.76 / digitalZoom));
  drawRegionToCanvas(video, vw, vh, roiFraction, deepPass ? 900 : 640, workCanvas, preferFlipped);

  const roiNative = await tryBarcodeDetectorOnSource(workCanvas);
  if (roiNative) {
    return { data: roiNative, engine: 'barcode-detector' };
  }

  const roiRaw = tryJsQrOnCanvas(workCanvas, 'none');
  if (roiRaw) {
    return { data: roiRaw, engine: preferFlipped ? 'jsqr-flipped' : 'jsqr-roi' };
  }

  const roiContrast = tryJsQrOnCanvas(workCanvas, 'contrast');
  if (roiContrast) {
    return { data: roiContrast, engine: 'jsqr-contrast' };
  }

  // Pass 2: Full frame (handles QR held closer, wider, or slightly off-center)
  drawRegionToCanvas(
    video,
    vw,
    vh,
    Math.min(1, 1 / digitalZoom),
    deepPass ? 960 : 680,
    workCanvas,
    preferFlipped
  );

  const fullRaw = tryJsQrOnCanvas(workCanvas, 'none');
  if (fullRaw) {
    return { data: fullRaw, engine: preferFlipped ? 'jsqr-flipped' : 'jsqr-full' };
  }

  // Pass 3: Alternating live passes to keep frame rate silky-smooth (~110ms)
  // Even ticks: Otsu binarized full frame (recovers low-light / screen glare / soft focus)
  // Odd ticks: Horizontally-flipped pass (auto-decodes hardware-mirrored laptop webcams!)
  if (deepPass || frameTick % 2 === 0) {
    const fullBinarized = tryJsQrOnCanvas(workCanvas, 'otsu');
    if (fullBinarized) {
      return { data: fullBinarized, engine: 'jsqr-binarized' };
    }
  }

  if (deepPass || frameTick % 2 === 1) {
    const altFlip = !preferFlipped;
    drawRegionToCanvas(video, vw, vh, roiFraction, 620, workCanvas, altFlip);
    const flippedNative = await tryBarcodeDetectorOnSource(workCanvas);
    if (flippedNative) {
      return { data: flippedNative, engine: 'jsqr-flipped' };
    }
    const flippedRaw = tryJsQrOnCanvas(workCanvas, 'none');
    if (flippedRaw) {
      return { data: flippedRaw, engine: 'jsqr-flipped' };
    }
    const flippedContrast = tryJsQrOnCanvas(workCanvas, 'contrast');
    if (flippedContrast) {
      return { data: flippedContrast, engine: 'jsqr-flipped' };
    }
  }

  return null;
}

/**
 * High-accuracy multi-scale, contrast-enhanced & flip-safe QR decoder for uploaded photos.
 */
export async function decodeQrFromImageElement(
  img: HTMLImageElement | HTMLCanvasElement
): Promise<QrDecodeResult | null> {
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  if (srcW <= 0 || srcH <= 0) return null;

  const nativeDirect = await tryBarcodeDetectorOnSource(img);
  if (nativeDirect) {
    return { data: nativeDirect, engine: 'barcode-detector' };
  }

  const workCanvas = document.createElement('canvas');
  const attempts: Array<{
    crop: number;
    maxDim: number;
    preprocess: JsQrPreprocess;
    flip: boolean;
    engine: QrDecodeResult['engine'];
  }> = [
    { crop: 1.0, maxDim: 1200, preprocess: 'none', flip: false, engine: 'jsqr-full' },
    { crop: 1.0, maxDim: 1200, preprocess: 'contrast', flip: false, engine: 'jsqr-contrast' },
    { crop: 1.0, maxDim: 1100, preprocess: 'otsu', flip: false, engine: 'jsqr-binarized' },
    { crop: 0.72, maxDim: 1000, preprocess: 'none', flip: false, engine: 'jsqr-roi' },
    { crop: 0.72, maxDim: 1000, preprocess: 'contrast', flip: false, engine: 'jsqr-contrast' },
    { crop: 0.48, maxDim: 900, preprocess: 'otsu', flip: false, engine: 'jsqr-binarized' },
    { crop: 1.0, maxDim: 720, preprocess: 'none', flip: false, engine: 'jsqr-full' },
    { crop: 1.0, maxDim: 1000, preprocess: 'none', flip: true, engine: 'jsqr-flipped' },
    { crop: 0.72, maxDim: 900, preprocess: 'contrast', flip: true, engine: 'jsqr-flipped' }
  ];

  for (const attempt of attempts) {
    drawRegionToCanvas(img, srcW, srcH, attempt.crop, attempt.maxDim, workCanvas, attempt.flip);
    const decoded = tryJsQrOnCanvas(workCanvas, attempt.preprocess);
    if (decoded) {
      return { data: decoded, engine: attempt.engine };
    }
  }

  return null;
}

/**
 * Captures a crisp high-resolution snapshot from the active video stream
 * (respecting active digital zoom if applied).
 */
export function captureVideoSnapshot(
  video: HTMLVideoElement,
  digitalZoom: number = 1
): { dataUrl: string; canvas: HTMLCanvasElement } | null {
  if (!video || video.readyState < 2) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;

  const cropFraction = Math.min(1, Math.max(0.33, 1 / Math.max(1, digitalZoom)));
  const canvas = drawRegionToCanvas(video, vw, vh, cropFraction, 1600);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  return { dataUrl, canvas };
}
