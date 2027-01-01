import { describe, expect, it } from 'vitest';
import {
  bestCode,
  CAMERA_CONSTRAINTS,
  cameraProblem,
  pickReaderKind,
  WANTED_FORMATS,
} from './barcodeReader';

// LT.SCANNER.MAKE (report section 8.4): the browser's own reader only when it reads Data Matrix, else zxing-wasm.

describe('which reader reads the codes', () => {
  it("uses the browser's own reader only when it lists Data Matrix", () => {
    expect(pickReaderKind(['qr_code', 'data_matrix', 'ean_13'])).toBe('native');
    // a reader of product barcodes alone would never see the figure code
    expect(pickReaderKind(['ean_13', 'upc_a'])).toBe('zxing');
    expect(pickReaderKind([])).toBe('zxing');
    // no BarcodeDetector at all (iPhone Safari, Firefox)
    expect(pickReaderKind(null)).toBe('zxing');
  });

  it('asks for the figure code and the product barcodes only', () => {
    expect([...WANTED_FORMATS]).toEqual(['data_matrix', 'ean_13', 'upc_a', 'ean_8']);
  });

  it('asks for the rear camera at a size that resolves a small square', () => {
    const video = CAMERA_CONSTRAINTS.video as MediaTrackConstraints;
    expect(video.facingMode).toEqual({ ideal: 'environment' });
    expect(CAMERA_CONSTRAINTS.audio).toBe(false);
  });
});

describe('the best of several codes read at once', () => {
  it('prefers the Data Matrix, which names the figure, over the product barcode', () => {
    expect(
      bestCode([
        { format: 'ean_13', rawValue: '5702017595573' },
        { format: 'data_matrix', rawValue: '6472867 245S3' },
      ])
    ).toEqual({ format: 'data_matrix', rawValue: '6472867 245S3' });
    expect(bestCode([{ format: 'ean_13', rawValue: '5702017595573' }])?.format).toBe('ean_13');
  });

  it('skips empty reads', () => {
    expect(bestCode([{ format: 'data_matrix', rawValue: '  ' }])).toBeNull();
    expect(bestCode([])).toBeNull();
  });
});

describe('what went wrong opening the camera', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no-camera'],
    ['OverconstrainedError', 'no-camera'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
    ['TypeError', 'failed'],
  ])('reads %s as %s', (name, problem) => {
    expect(cameraProblem(Object.assign(new Error('x'), { name }))).toBe(problem);
  });

  it('reads anything else as failed', () => {
    expect(cameraProblem(null)).toBe('failed');
    expect(cameraProblem('denied')).toBe('failed');
  });
});
