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
}

export interface QrDecodeResult {
  data: string;
  engine: 'barcode-detector' | 'jsqr-full' | 'jsqr-roi' | 'jsqr-contrast';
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

  if (!track) return defaultInfo;

  try {
    const caps = (typeof track.getCapabilities === 'function'
      ? track.getCapabilities()
      : {}) as Record<string, any>;

    const focusModes: string[] = Array.isArray(caps.focusMode) ? caps.focusMode : [];
    const exposureModes: string[] = Array.isArray(caps.exposureMode) ? caps.exposureMode : [];
    const whiteBalanceModes: string[] = Array.isArray(caps.whiteBalanceMode)
      ? caps.whiteBalanceMode
      : [];

    const hasTorch = Boolean(caps.torch);
    const hasAutoFocus = focusModes.length > 0;
    const hasHardwareZoom =
      caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min;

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
        // Fallback: try applying focusMode alone if combined constraints fail on some Android/iOS drivers
        if (advancedConstraint.focusMode) {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: advancedConstraint.focusMode }]
            } as any);
          } catch {
            // Ignore driver-specific rejection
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
      activeFocusMode
    };
  } catch {
    return defaultInfo;
  }
}

/**
 * Triggers an immediate lens refocus cycle (tap-to-focus or Auto Focus button).
 * Uses `single-shot` pulse (if available) and then restores `continuous` auto-focus.
 */
export async function triggerManualRefocus(
  track: MediaStreamTrack | undefined,
  pointOfInterest?: { x: number; y: number }
): Promise<boolean> {
  if (!track || typeof track.applyConstraints !== 'function') return false;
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
      await track.applyConstraints({ advanced: [pulseConstraint] } as any);
    }

    // Re-engage continuous auto-focus shortly after single-shot lock so movement stays crisp
    if (focusModes.includes('continuous') && pulseConstraint.focusMode === 'single-shot') {
      setTimeout(() => {
        if (track.readyState === 'live') {
          track
            .applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as any)
            .catch(() => {});
        }
      }, 650);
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
  if (!track || typeof track.applyConstraints !== 'function') return false;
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
 * Boosts grayscale contrast in-place on an ImageData buffer so printed dark-navy (#002B66)
 * QR codes on white paper pop cleanly under glare, low light, or slight blur.
 */
function enhanceContrastForPrintedQr(imageData: ImageData): ImageData {
  const data = imageData.data;
  let minLum = 255;
  let maxLum = 0;

  // Subsample stride for fast min/max histogram stretch
  for (let i = 0; i < data.length; i += 16) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  const range = Math.max(24, maxLum - minLum);
  const mid = minLum + range * 0.52;

  for (let i = 0; i < data.length; i += 4) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    // Steep S-curve contrast around midpoint to crisp up navy-on-white QR modules
    let normalized = ((lum - minLum) / range) * 255;
    normalized = normalized < mid - minLum ? normalized * 0.55 : Math.min(255, normalized * 1.25 + 22);
    const val = normalized < 0 ? 0 : normalized > 255 ? 255 : normalized | 0;
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
  }

  return imageData;
}

function tryJsQrOnCanvas(
  canvas: HTMLCanvasElement,
  withContrastBoost: boolean
): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 16 || canvas.height < 16) return null;

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (withContrastBoost) {
    enhanceContrastForPrintedQr(imageData);
  }

  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth'
  });
  return decoded?.data?.trim() || null;
}

/**
 * Draws a cropped/scaled region of a video/image/canvas into a reusable canvas.
 */
function drawRegionToCanvas(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  cropFraction: number, // 1.0 = full frame, 0.65 = center 65%
  maxDimension: number,
  targetCanvas?: HTMLCanvasElement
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
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, dstW, dstH);
  }
  return canvas;
}

/**
 * High-accuracy multi-pass QR decoder for live camera video frames.
 * Combines native hardware BarcodeDetector (when available) + center-ROI + contrast-boosted jsQR.
 */
export async function decodeQrFromVideoFrame(
  video: HTMLVideoElement,
  options?: {
    digitalZoom?: number;
    deepPass?: boolean;
    workCanvas?: HTMLCanvasElement;
  }
): Promise<QrDecodeResult | null> {
  if (!video || video.readyState < 2) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;

  const digitalZoom = Math.max(1, options?.digitalZoom || 1);
  const deepPass = Boolean(options?.deepPass);
  const workCanvas = options?.workCanvas || document.createElement('canvas');

  // Pass 0: Native BarcodeDetector (hardware accelerated on Chrome/Edge/Android)
  const detector = getBarcodeDetector();
  if (detector) {
    try {
      const detections = await detector.detect(video);
      const found = detections?.find(d => d?.rawValue && d.rawValue.trim().length > 0);
      if (found?.rawValue) {
        return { data: found.rawValue.trim(), engine: 'barcode-detector' };
      }
    } catch {
      // Fall through to canvas passes
    }
  }

  // Pass 1: Center ROI matching viewfinder + digital zoom
  const roiFraction = Math.min(1, Math.max(0.32, 0.72 / digitalZoom));
  drawRegionToCanvas(video, vw, vh, roiFraction, deepPass ? 960 : 680, workCanvas);

  if (detector) {
    try {
      const roiDetections = await detector.detect(workCanvas);
      const found = roiDetections?.find(d => d?.rawValue && d.rawValue.trim().length > 0);
      if (found?.rawValue) {
        return { data: found.rawValue.trim(), engine: 'barcode-detector' };
      }
    } catch {
      // Continue to jsQR
    }
  }

  const roiRaw = tryJsQrOnCanvas(workCanvas, false);
  if (roiRaw) {
    return { data: roiRaw, engine: 'jsqr-roi' };
  }

  // Pass 2: Contrast-enhanced Center ROI (specifically rescues printed navy-blue #002B66 stickers)
  const roiContrast = tryJsQrOnCanvas(workCanvas, true);
  if (roiContrast) {
    return { data: roiContrast, engine: 'jsqr-contrast' };
  }

  // Pass 3: Scaled full frame (handles QR held closer/slightly off-center)
  drawRegionToCanvas(video, vw, vh, Math.min(1, 1 / digitalZoom), deepPass ? 1024 : 720, workCanvas);
  const fullRaw = tryJsQrOnCanvas(workCanvas, false);
  if (fullRaw) {
    return { data: fullRaw, engine: 'jsqr-full' };
  }

  // Pass 4 (Deep Snapshot Mode only): Tighter center crop + contrast boost on full frame
  if (deepPass) {
    const fullContrast = tryJsQrOnCanvas(workCanvas, true);
    if (fullContrast) {
      return { data: fullContrast, engine: 'jsqr-contrast' };
    }

    drawRegionToCanvas(video, vw, vh, 0.45, 900, workCanvas);
    const tightRaw = tryJsQrOnCanvas(workCanvas, false);
    if (tightRaw) {
      return { data: tightRaw, engine: 'jsqr-roi' };
    }
    const tightContrast = tryJsQrOnCanvas(workCanvas, true);
    if (tightContrast) {
      return { data: tightContrast, engine: 'jsqr-contrast' };
    }
  }

  return null;
}

/**
 * High-accuracy multi-scale & contrast-enhanced QR decoder for uploaded or snapped photos.
 */
export async function decodeQrFromImageElement(
  img: HTMLImageElement | HTMLCanvasElement
): Promise<QrDecodeResult | null> {
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  if (srcW <= 0 || srcH <= 0) return null;

  const detector = getBarcodeDetector();
  if (detector) {
    try {
      const detections = await detector.detect(img);
      const found = detections?.find(d => d?.rawValue && d.rawValue.trim().length > 0);
      if (found?.rawValue) {
        return { data: found.rawValue.trim(), engine: 'barcode-detector' };
      }
    } catch {
      // Fallback to multi-scale jsQR
    }
  }

  const workCanvas = document.createElement('canvas');
  const attempts: Array<{ crop: number; maxDim: number; contrast: boolean; engine: QrDecodeResult['engine'] }> = [
    { crop: 1.0, maxDim: 1200, contrast: false, engine: 'jsqr-full' },
    { crop: 1.0, maxDim: 1200, contrast: true, engine: 'jsqr-contrast' },
    { crop: 0.7, maxDim: 1000, contrast: false, engine: 'jsqr-roi' },
    { crop: 0.7, maxDim: 1000, contrast: true, engine: 'jsqr-contrast' },
    { crop: 0.45, maxDim: 900, contrast: true, engine: 'jsqr-contrast' },
    { crop: 1.0, maxDim: 680, contrast: false, engine: 'jsqr-full' }
  ];

  for (const attempt of attempts) {
    drawRegionToCanvas(img, srcW, srcH, attempt.crop, attempt.maxDim, workCanvas);
    const decoded = tryJsQrOnCanvas(workCanvas, attempt.contrast);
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
