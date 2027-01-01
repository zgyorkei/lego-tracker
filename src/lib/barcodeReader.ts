/**
 * Reads barcodes for the Scanner (LT.SCANNER.MAKE, research report section 8.4): the browser's own BarcodeDetector
 * when it reads Data Matrix (Android Chrome), else barcode-detector's ponyfill over zxing-wasm (iPhone Safari, Firefox,
 * desktop browsers), both pinned exactly in package.json. The zxing .wasm is self-hosted: it is bundled with the app
 * (Vite's `?url`, so the service worker's precache carries it) and never fetched from a CDN.
 */

/** The codes a CMF box carries: the large Data Matrix (the figure) and the product barcode (the series). */
export const WANTED_FORMATS = ['data_matrix', 'ean_13', 'upc_a', 'ean_8'] as const;

export type ReaderKind = 'native' | 'zxing';

export interface DetectedCode {
  format: string;
  rawValue: string;
}

export interface BarcodeReader {
  kind: ReaderKind;
  detect(source: HTMLVideoElement | ImageBitmap | HTMLCanvasElement): Promise<DetectedCode[]>;
}

/** The native reader only when it lists Data Matrix: one that reads EAN alone would never see the figure code. */
export const pickReaderKind = (nativeFormats: readonly string[] | null): ReaderKind =>
  nativeFormats?.includes('data_matrix') ? 'native' : 'zxing';

interface NativeDetector {
  detect(source: unknown): Promise<DetectedCode[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

async function nativeFormats(): Promise<string[] | null> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Native || typeof Native.getSupportedFormats !== 'function') return null;
  try {
    return await Native.getSupportedFormats();
  } catch {
    return null;
  }
}

let shared: Promise<BarcodeReader> | null = null;

/** One reader per page (the wasm module is large); a failed start is tried again on the next call. */
export function createBarcodeReader(): Promise<BarcodeReader> {
  shared ??= makeReader().catch((err) => {
    shared = null;
    throw err;
  });
  return shared;
}

async function makeReader(): Promise<BarcodeReader> {
  const formats = await nativeFormats();
  if (pickReaderKind(formats) === 'native' && formats) {
    const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector!;
    const detector = new Native({ formats: WANTED_FORMATS.filter((f) => formats.includes(f)) });
    return { kind: 'native', detect: (source) => detector.detect(source) };
  }
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  await prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith('.wasm') ? wasmUrl : prefix + path,
    },
    fireImmediately: true,
  });
  const detector = new BarcodeDetector({ formats: [...WANTED_FORMATS] });
  return {
    kind: 'zxing',
    detect: async (source) =>
      (await detector.detect(source)).map((c) => ({ format: c.format, rawValue: c.rawValue })),
  };
}

/** The best of several codes read at once: a Data Matrix names the figure, a product barcode only the series. */
export function bestCode(codes: readonly DetectedCode[]): DetectedCode | null {
  return (
    codes.find((c) => c.format === 'data_matrix' && c.rawValue.trim() !== '') ??
    codes.find((c) => c.rawValue.trim() !== '') ??
    null
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The camera

export type CameraProblem = 'denied' | 'no-camera' | 'busy' | 'insecure' | 'unsupported' | 'failed';

/** What went wrong opening the camera, from getUserMedia's error (or its absence). */
export function cameraProblem(err: unknown): CameraProblem {
  const name = (err as { name?: unknown } | null)?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-camera';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'failed';
  }
}

export const CAMERA_PROBLEM_TEXT: Record<CameraProblem, string> = {
  denied:
    'The camera is blocked for this app. Allow the camera in the browser or the phone settings for this site, then press Start camera again. You can also take a photo or type the code.',
  'no-camera':
    'No camera was found on this device. Take a photo with another app and pick it, or type the code.',
  busy: 'The camera is in use by another app, or it could not start. Close the other app and try again.',
  insecure:
    'The camera works only over a secure connection (https). Open the app from its https address.',
  unsupported:
    'This browser cannot open the camera from a page. Take a photo and pick it, or type the code.',
  failed: 'The camera could not be opened. Try again, take a photo, or type the code.',
};

/** Whether this page can ask for the camera at all, before it asks. */
export function cameraSupport(): CameraProblem | null {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.isSecureContext === false) return 'insecure';
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function')
    return 'unsupported';
  return null;
}

/** The rear camera, at a size that can resolve a small printed square (report section 8.4). */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
};
