import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Camera, CameraOff, Flashlight, ImageUp, Loader2, Search } from 'lucide-react';
import { readScan } from '../../lib/minifigCodes';
import {
  bestCode,
  CAMERA_CONSTRAINTS,
  CAMERA_PROBLEM_TEXT,
  cameraProblem,
  cameraSupport,
  createBarcodeReader,
  type BarcodeReader,
  type CameraProblem,
  type DetectedCode,
} from '../lib/barcodeReader';
import { resultView, tableLine, type ResultTone, type ResultView } from '../lib/scannerResult';
import type { Resolved, TableState } from '../lib/scannerTable';

/**
 * The Scanner (LT.SCANNER.MAKE; the user: "a scanner that checks the codes on the boxes and shows which minifig is in the
 * box / it should only be available in the pwa of lego tracker, as a new menu in the bottom bar called Scanner").
 * The camera reads the large Data Matrix on the bottom of a collectible minifigure box (or the product barcode, which
 * names the series only); a photo and a typed code are the fallbacks the research report asks for. The words of every
 * result are src/lib/scannerResult.ts, the table and its automatic update src/lib/scannerTable.ts.
 */

type CameraState = 'idle' | 'asking' | 'starting' | 'scanning' | CameraProblem;
type ReadFrom = 'camera' | 'photo' | 'typed';

interface Shown {
  view: ResultView;
  raw: string;
  from: ReadFrom;
}

const SCAN_EVERY_MS = 250;

const TONE_CLASS: Record<ResultTone, string> = {
  found: 'bg-green-50 border-green-600',
  narrowed: 'bg-amber-50 border-amber-500',
  series: 'bg-blue-50 border-lego-blue',
  missing: 'bg-gray-50 border-gray-500',
  unknown: 'bg-gray-50 border-gray-500',
};

export function ScannerView({
  onBack,
  table,
  loadError,
  resolve,
}: {
  onBack(): void;
  table: TableState | null;
  loadError: string | null;
  resolve(input: string): Promise<Resolved>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const handlingRef = useRef(false);
  const lastBarcodeRef = useRef<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState<CameraState>('idle');
  const [readerNote, setReaderNote] = useState<string | null>(null);
  const [torch, setTorch] = useState<{ on: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [typed, setTyped] = useState('');
  const [typedNote, setTypedNote] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorch(null);
    setCamera((c) => (c === 'scanning' || c === 'starting' || c === 'asking' ? 'idle' : c));
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const lookUp = useCallback(
    async (raw: string, from: ReadFrom) => {
      setBusy(true);
      try {
        const resolved = await resolve(raw);
        setShown({ view: resultView(resolved), raw, from });
      } catch (err) {
        setShown({
          view: {
            tone: 'unknown',
            title: 'The code could not be looked up',
            lines: [err instanceof Error ? err.message : 'The box codes could not be loaded.'],
            figures: [],
            warning: null,
            checkLine: null,
          },
          raw,
          from,
        });
      } finally {
        setBusy(false);
      }
    },
    [resolve]
  );

  /** A code the camera read: a figure code ends the scan, a product barcode is shown while the scan goes on. */
  const onCameraRead = useCallback(
    async (code: DetectedCode) => {
      const read = readScan(code.rawValue);
      if (read.kind === 'product-barcode') {
        if (lastBarcodeRef.current === read.barcode) return;
        lastBarcodeRef.current = read.barcode;
        await lookUp(code.rawValue, 'camera');
        return;
      }
      stopCamera();
      await lookUp(code.rawValue, 'camera');
    },
    [lookUp, stopCamera]
  );

  const scanLoop = useCallback(
    (reader: BarcodeReader) => {
      const tick = async () => {
        const video = videoRef.current;
        if (!streamRef.current) return;
        if (video && video.readyState >= 2 && !handlingRef.current) {
          try {
            const best = bestCode(await reader.detect(video));
            if (best) {
              handlingRef.current = true;
              await onCameraRead(best);
            }
          } catch {
            // A frame that could not be read; the next one is tried.
          } finally {
            handlingRef.current = false;
          }
        }
        if (streamRef.current) timerRef.current = window.setTimeout(tick, SCAN_EVERY_MS);
      };
      timerRef.current = window.setTimeout(tick, SCAN_EVERY_MS);
    },
    [onCameraRead]
  );

  const startCamera = async () => {
    const unsupported = cameraSupport();
    if (unsupported) return setCamera(unsupported);
    setReaderNote(null);
    lastBarcodeRef.current = null;
    setCamera('asking');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
    } catch (err) {
      return setCamera(cameraProblem(err));
    }
    streamRef.current = stream;
    setCamera('starting');
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      await video.play().catch(() => {});
    }
    const track = stream.getVideoTracks()[0];
    const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
    if (caps.torch) setTorch({ on: false });
    if (caps.focusMode?.includes('continuous')) {
      track
        .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
        .catch(() => {});
    }
    let reader: BarcodeReader;
    try {
      reader = await createBarcodeReader();
    } catch (err) {
      stopCamera();
      setReaderNote(
        `The code reader could not start${err instanceof Error ? `: ${err.message}` : ''}. Type the code instead.`
      );
      return;
    }
    if (!streamRef.current) return;
    setCamera('scanning');
    scanLoop(reader);
  };

  const toggleTorch = () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torch) return;
    const on = !torch.on;
    track
      .applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
      .then(() => setTorch({ on }))
      .catch(() => setTorch(null));
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setReaderNote(null);
    setBusy(true);
    try {
      const reader = await createBarcodeReader();
      const bitmap = await createImageBitmap(file);
      const best = bestCode(await reader.detect(bitmap));
      bitmap.close();
      if (!best) {
        setReaderNote(
          'No code was found in the photo. Take it closer, in good light, with the square code sharp and filling a good part of the picture, or type the code.'
        );
        return;
      }
      await lookUp(best.rawValue, 'photo');
    } catch (err) {
      setReaderNote(
        `The photo could not be read${err instanceof Error ? `: ${err.message}` : ''}. Type the code instead.`
      );
    } finally {
      setBusy(false);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const onTyped = async (e: FormEvent) => {
    e.preventDefault();
    const value = typed.trim();
    if (!value)
      return setTypedNote(
        'Type the seven digits of the box code (the first group of the square code).'
      );
    setTypedNote(null);
    await lookUp(value, 'typed');
  };

  const live = camera === 'scanning' || camera === 'starting' || camera === 'asking';
  const cameraLine =
    camera === 'idle'
      ? 'Point the camera at the large square code on the bottom of the box.'
      : camera === 'asking'
        ? "Asking for the camera. Allow it in the browser's prompt."
        : camera === 'starting'
          ? 'Starting the code reader...'
          : camera === 'scanning'
            ? 'Looking for a code. Hold the square code inside the frame, about 10 cm away, in good light.'
            : CAMERA_PROBLEM_TEXT[camera];
  const cameraProblemShown = !live && camera !== 'idle';

  return (
    <section data-scanner-view="" aria-label="Scanner" className="max-w-xl mx-auto">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 mb-3.5 text-xs font-black uppercase text-lego-blue underline"
      >
        <ArrowLeft size={14} /> Back to my sets
      </button>
      <h2 className="m-0 mb-1 text-lg sm:text-2xl font-black uppercase tracking-tight">Scanner</h2>
      <p className="m-0 mb-3 text-xs font-bold text-gray-600">
        Which collectible minifigure is in the box: scan the large square code on the bottom of a
        cardboard box (Series 25 and later).
      </p>

      <div className="lego-card p-3 mb-3">
        <div className="relative w-full aspect-[4/3] bg-black rounded-lg overflow-hidden border-2 border-black">
          <video
            ref={videoRef}
            data-scanner-video=""
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${live ? '' : 'invisible'}`}
          />
          {live ? (
            <div
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 size-[46%] -translate-x-1/2 -translate-y-1/2 rounded-md border-4 border-lego-yellow shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-white/70">
              {cameraProblemShown ? (
                <CameraOff size={44} aria-hidden="true" />
              ) : (
                <Camera size={44} aria-hidden="true" />
              )}
            </div>
          )}
        </div>
        <p
          data-camera-state={camera}
          role={cameraProblemShown ? 'alert' : undefined}
          className={`m-0 mt-2 text-xs font-bold ${cameraProblemShown ? 'text-lego-red' : 'text-gray-700'}`}
        >
          {cameraLine}
        </p>
        <div className="flex flex-wrap gap-2 mt-2">
          {live ? (
            <button
              type="button"
              onClick={stopCamera}
              className="px-3 py-2 bg-black text-white rounded font-black text-xs uppercase flex items-center gap-2"
            >
              <CameraOff size={14} /> Stop
            </button>
          ) : (
            <button
              type="button"
              data-start-camera=""
              onClick={() => void startCamera()}
              className="px-3 py-2 bg-lego-red text-white border-2 border-black rounded font-black text-xs uppercase flex items-center gap-2"
            >
              <Camera size={14} /> Start camera
            </button>
          )}
          {torch && (
            <button
              type="button"
              onClick={toggleTorch}
              aria-pressed={torch.on}
              className="px-3 py-2 border-2 border-black rounded font-black text-xs uppercase flex items-center gap-2 bg-white"
            >
              <Flashlight size={14} /> Light
            </button>
          )}
          <button
            type="button"
            onClick={() => photoRef.current?.click()}
            disabled={busy}
            className="px-3 py-2 border-2 border-black rounded font-black text-xs uppercase flex items-center gap-2 bg-white disabled:opacity-50"
          >
            <ImageUp size={14} /> Use a photo
          </button>
          <input
            ref={photoRef}
            data-scanner-photo=""
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void onPhoto(e.target.files?.[0])}
          />
        </div>
        {readerNote && (
          <p role="alert" className="m-0 mt-2 text-xs font-bold text-lego-red">
            {readerNote}
          </p>
        )}
      </div>

      <form onSubmit={(e) => void onTyped(e)} className="lego-card p-3 mb-3">
        <label htmlFor="scanner-code" className="block text-xs font-black uppercase mb-1">
          Type the code
        </label>
        <div className="flex gap-2">
          <input
            id="scanner-code"
            data-manual-code=""
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            inputMode="text"
            autoComplete="off"
            placeholder="6652344 or 6652344 S"
            maxLength={60}
            className="flex-1 min-w-0 px-3 py-2 border-2 border-black rounded font-bold text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-3 py-2 bg-lego-blue text-white border-2 border-black rounded font-black text-xs uppercase flex items-center gap-2 disabled:opacity-50"
          >
            <Search size={14} /> Look up
          </button>
        </div>
        <p className="m-0 mt-1 text-[11px] font-bold text-gray-600">
          {typedNote ??
            'The seven digits of the box code, optionally with the factory letter (S or R). A product barcode (12 or 13 digits) names the series.'}
        </p>
      </form>

      {busy && (
        <p
          data-scanner-busy=""
          className="flex items-center gap-2 m-0 mb-3 text-xs font-bold text-gray-700"
        >
          <Loader2 size={14} className="animate-spin" /> Looking the code up, and checking the
          trusted sources if it is new...
        </p>
      )}

      {shown && !busy && <ScanResult shown={shown} />}

      <p data-table-line="" className="m-0 mt-2 text-[11px] font-bold text-gray-600">
        {loadError ? `The box codes could not be loaded: ${loadError}` : tableLine(table)}
      </p>
      {table?.problem && (
        <p
          role="alert"
          data-table-problem=""
          className="m-0 mt-1 text-[11px] font-bold text-lego-red"
        >
          {table.problem}
        </p>
      )}
    </section>
  );
}

function ScanResult({ shown }: { shown: Shown }) {
  const { view } = shown;
  return (
    <div
      data-scanner-result=""
      data-tone={view.tone}
      aria-live="polite"
      className={`border-4 rounded-xl p-3 mb-3 ${TONE_CLASS[view.tone]}`}
    >
      <h3 data-result-title="" className="m-0 mb-1 text-base font-black">
        {view.title}
      </h3>
      {view.lines.map((line) => (
        <p key={line} className="m-0 mb-1 text-xs font-bold text-gray-800">
          {line}
        </p>
      ))}
      {view.warning && (
        <p role="alert" className="m-0 mb-1 text-xs font-black text-amber-800">
          {view.warning}
        </p>
      )}
      {view.figures.length > 0 && (
        <ul className="list-none m-0 mt-2 p-0 grid gap-2">
          {view.figures.map((f) => (
            <li
              key={f.key}
              data-result-figure={f.key}
              className="flex items-center gap-3 bg-white border-2 border-black rounded-lg p-2"
            >
              {f.image ? (
                <img
                  src={f.image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="size-14 shrink-0 object-contain"
                />
              ) : (
                <span className="size-14 shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block text-sm font-black">{f.name}</span>
                <span className="block text-[11px] font-bold text-gray-600">{f.series}</span>
                {f.codeLine && (
                  <span className="block text-[11px] font-bold text-gray-700">{f.codeLine}</span>
                )}
                {f.sourceLine && (
                  <span className="block text-[11px] font-bold text-gray-500">{f.sourceLine}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {view.checkLine && (
        <p data-check-line="" className="m-0 mt-2 text-[11px] font-bold text-gray-700">
          {view.checkLine}
        </p>
      )}
      <p className="m-0 mt-2 text-[11px] font-bold text-gray-500 break-all">
        {shown.from === 'typed'
          ? 'Typed'
          : shown.from === 'photo'
            ? 'Read from the photo'
            : 'Read by the camera'}
        : {shown.raw}
      </p>
    </div>
  );
}
