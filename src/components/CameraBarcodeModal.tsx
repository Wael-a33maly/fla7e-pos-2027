import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';

interface CameraBarcodeModalProps {
  onClose: () => void;
  onScan: (code: string) => boolean;
}

interface NativeBarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

const NATIVE_POS_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'codabar',
  'qr_code',
];

const SAME_CODE_COOLDOWN_MS = 850;
const ZXING_FRAME_INTERVAL_MS = 65;
const NATIVE_FRAME_INTERVAL_MS = 50;

/**
 * High-speed hybrid camera barcode scanner for mobile phones and POS webcams.
 *
 * Strategy:
 *  1) Native hardware-accelerated `BarcodeDetector` API when available (Android Chrome,
 *     Edge, POS Chromium kiosks) directly on the live `<video>` stream for sub-100ms lock-on.
 *  2) High-speed tuned `@zxing/browser` fallback (iOS Safari, Firefox) restricted strictly
 *     to retail POS formats with `TRY_HARDER`, center-ROI cropping (plus periodic full-frame
 *     and contrast-boost passes) for maximum sensitivity on small/angled/low-light labels.
 */
export const CameraBarcodeModal: React.FC<CameraBarcodeModalProps> = ({ onClose, onScan }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeDeviceIdRef = useRef<string>('');
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const flashResetTimerRef = useRef<number | null>(null);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [retryNonce, setRetryNonce] = useState<number>(0);
  const [status, setStatus] = useState<'loading' | 'active' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [continuous, setContinuous] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [lastScannedCode, setLastScannedCode] = useState<string>('');
  const [lastScannedMatched, setLastScannedMatched] = useState<boolean | null>(null);
  const [scanCount, setScanCount] = useState<number>(0);
  const [flashState, setFlashState] = useState<'idle' | 'ok' | 'miss'>('idle');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [zoomCaps, setZoomCaps] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomValue, setZoomValue] = useState<number>(1);

  const continuousRef = useRef(continuous);
  const soundEnabledRef = useRef(soundEnabled);
  continuousRef.current = continuous;
  soundEnabledRef.current = soundEnabled;

  // Reusable zero-latency AudioContext (avoids per-scan constructor delay & limit on mobile browsers)
  const playFeedbackTone = useCallback((matched: boolean) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = matched ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(matched ? 1560 : 320, ctx.currentTime);
      gain.gain.setValueAtTime(matched ? 0.09 : 0.07, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (matched ? 0.085 : 0.14));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + (matched ? 0.09 : 0.15));
    } catch {
      // Ignore restricted audio environments
    }
  }, []);

  const triggerScanFeedback = useCallback(
    (matched: boolean) => {
      if (soundEnabledRef.current) {
        playFeedbackTone(matched);
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(matched ? 45 : [25, 35, 25]);
        } catch {
          // ignore
        }
      }
      setFlashState(matched ? 'ok' : 'miss');
      if (flashResetTimerRef.current !== null) {
        window.clearTimeout(flashResetTimerRef.current);
      }
      flashResetTimerRef.current = window.setTimeout(() => {
        setFlashState('idle');
      }, 360);
    },
    [playFeedbackTone]
  );

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      if (flashResetTimerRef.current !== null) {
        window.clearTimeout(flashResetTimerRef.current);
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rafId: number | null = null;
    let timerId: number | null = null;

    const stopStream = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      const video = videoRef.current;
      if (video && video.srcObject) {
        video.srcObject = null;
      }
      setTorchOn(false);
      setTorchSupported(false);
      setZoomCaps(null);
      setZoomValue(1);
    };

    const handleDecodedCode = (rawCode: string): boolean => {
      const code = rawCode.trim();
      if (!code) return false;
      const now = Date.now();
      // Rapid same-code debounce; different barcodes fire with 0ms delay!
      if (lastScanRef.current.code === code && now - lastScanRef.current.at < SAME_CODE_COOLDOWN_MS) {
        return false;
      }
      lastScanRef.current = { code, at: now };

      const matched = onScanRef.current(code);
      setLastScannedCode(code);
      setLastScannedMatched(matched);
      if (matched) {
        setScanCount((c) => c + 1);
      }
      triggerScanFeedback(matched);

      if (!continuousRef.current && matched) {
        stopStream();
        onCloseRef.current();
        return true;
      }
      return false;
    };

    const startScanner = async () => {
      setStatus('loading');
      setErrorMsg('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setErrorMsg('المتصفح الحالي لا يدعم الوصول إلى الكاميرا أو أن الصفحة لا تعمل عبر HTTPS.');
        return;
      }

      try {
        // Request sharp HD video stream with environment rear camera preference
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? {
              deviceId: { exact: selectedDeviceId },
              width: { ideal: 1920, min: 640 },
              height: { ideal: 1080, min: 480 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920, min: 640 },
              height: { ideal: 1080, min: 480 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopStream();
          return;
        }

        videoEl.srcObject = stream;
        void videoEl.play().catch(() => {});
        if (cancelled) {
          stopStream();
          return;
        }

        const track = stream.getVideoTracks()[0];
        activeDeviceIdRef.current = track?.getSettings?.().deviceId || '';

        // Apply continuous autofocus / exposure / white balance when supported by hardware
        if (track && typeof track.applyConstraints === 'function') {
          const caps = (
            typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
          ) as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
            exposureMode?: string[];
            whiteBalanceMode?: string[];
            zoom?: { min: number; max: number; step: number };
          };

          setTorchSupported(Boolean(caps.torch));

          if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            setZoomCaps({
              min: caps.zoom.min,
              max: Math.min(caps.zoom.max, 4),
              step: caps.zoom.step || 0.1,
            });
            setZoomValue(Math.max(caps.zoom.min, Math.min(1, caps.zoom.max)));
          }

          const advanced: Record<string, unknown> = {};
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            advanced.focusMode = 'continuous';
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
            advanced.exposureMode = 'continuous';
          }
          if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) {
            advanced.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(advanced).length > 0) {
            track
              .applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] })
              .catch(() => {});
          }
        }

        setStatus('active');

        // Populate camera list WITHOUT changing selectedDeviceId (avoids double camera restart flicker!)
        navigator.mediaDevices
          .enumerateDevices()
          .then((all) => {
            if (!cancelled) {
              setDevices(all.filter((d) => d.kind === 'videoinput'));
            }
          })
          .catch(() => {});

        // Tier 1: Native Hardware BarcodeDetector (fastest & most sensitive)
        const DetectorCtor = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
        ).BarcodeDetector;

        let nativeDetector: NativeBarcodeDetectorLike | null = null;
        if (DetectorCtor) {
          try {
            let supportedFormats = NATIVE_POS_FORMATS;
            if (typeof DetectorCtor.getSupportedFormats === 'function') {
              const deviceFormats = await DetectorCtor.getSupportedFormats();
              const filtered = NATIVE_POS_FORMATS.filter((f) => deviceFormats.includes(f));
              if (filtered.length > 0) {
                supportedFormats = filtered;
              }
            }
            nativeDetector = new DetectorCtor({ formats: supportedFormats });
          } catch {
            nativeDetector = null;
          }
        }

        if (nativeDetector && !cancelled) {
          let lastAttemptAt = 0;
          let busy = false;
          let consecutiveFailures = 0;

          const startZxingFallback = async () => {
            if (cancelled) return;
            await runZxingScanner(videoEl);
          };

          const nativeLoop = async (ts: number) => {
            if (cancelled) return;
            if (!busy && ts - lastAttemptAt >= NATIVE_FRAME_INTERVAL_MS && videoEl.readyState >= 2) {
              busy = true;
              lastAttemptAt = ts;
              try {
                const hits = await nativeDetector!.detect(videoEl);
                consecutiveFailures = 0;
                if (!cancelled && hits && hits.length > 0) {
                  const first = hits.find((h) => h.rawValue && h.rawValue.trim().length > 0);
                  if (first?.rawValue) {
                    const closed = handleDecodedCode(first.rawValue);
                    if (closed) return;
                  }
                }
              } catch {
                consecutiveFailures += 1;
                if (consecutiveFailures >= 5) {
                  busy = false;
                  void startZxingFallback();
                  return;
                }
              } finally {
                busy = false;
              }
            }
            if (!cancelled) {
              rafId = requestAnimationFrame(nativeLoop);
            }
          };

          rafId = requestAnimationFrame(nativeLoop);
          return;
        }

        // Tier 2: High-Speed ROI-Cropped ZXing Fallback (iOS Safari / Firefox / Legacy POS)
        async function runZxingScanner(targetVideo: HTMLVideoElement) {
          const [{ BrowserMultiFormatReader, BarcodeFormat }, zxingLib] = await Promise.all([
            import('@zxing/browser'),
            import('@zxing/library'),
          ]);
          if (cancelled) return;

          const hints = new Map<unknown, unknown>();
          hints.set(zxingLib.DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_A,
            BarcodeFormat.UPC_E,
            BarcodeFormat.CODE_128,
            BarcodeFormat.CODE_39,
            BarcodeFormat.ITF,
            BarcodeFormat.CODABAR,
            BarcodeFormat.QR_CODE,
          ]);
          hints.set(zxingLib.DecodeHintType.TRY_HARDER, true);

          const reader = new BrowserMultiFormatReader(hints as Map<never, never>, {
            delayBetweenScanAttempts: ZXING_FRAME_INTERVAL_MS,
            delayBetweenScanSuccess: 120,
          });

          if (!canvasRef.current) {
            canvasRef.current = document.createElement('canvas');
          }
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;

          let frameTick = 0;

          const scanNextFrame = () => {
            if (cancelled) return;

            if (targetVideo.readyState >= 2 && targetVideo.videoWidth > 0 && targetVideo.videoHeight > 0) {
              const vw = targetVideo.videoWidth;
              const vh = targetVideo.videoHeight;
              frameTick += 1;

              // Alternate between crisp center ROI (84% x 58%) and occasional full frame (every 4th tick)
              const useFullFrame = frameTick % 4 === 0;
              const sx = useFullFrame ? 0 : Math.round(vw * 0.08);
              const sy = useFullFrame ? 0 : Math.round(vh * 0.21);
              const sw = useFullFrame ? vw : Math.round(vw * 0.84);
              const sh = useFullFrame ? vh : Math.round(vh * 0.58);

              // Cap canvas max edge to 960px for crisp thin bars at high frame speed
              const scale = Math.min(1, 960 / Math.max(sw, sh));
              const dw = Math.max(160, Math.round(sw * scale));
              const dh = Math.max(120, Math.round(sh * scale));

              if (canvas.width !== dw || canvas.height !== dh) {
                canvas.width = dw;
                canvas.height = dh;
              }

              // Subtle contrast boost every 3rd miss for glossy/faded/low-light labels
              const applyContrast = frameTick % 3 === 0;
              ctx.filter = applyContrast ? 'contrast(1.35) brightness(1.06)' : 'none';
              ctx.drawImage(targetVideo, sx, sy, sw, sh, 0, 0, dw, dh);
              if (applyContrast) {
                ctx.filter = 'none';
              }

              try {
                const res = reader.decodeFromCanvas(canvas);
                const text = res?.getText();
                if (text) {
                  const closed = handleDecodedCode(text);
                  if (closed) return;
                }
              } catch {
                // NotFoundException on empty frame — expected, keep scanning smoothly
              }
            }

            if (!cancelled) {
              timerId = window.setTimeout(scanNextFrame, ZXING_FRAME_INTERVAL_MS);
            }
          };

          scanNextFrame();
        }

        await runZxingScanner(videoEl);
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string })?.name || '';
        setStatus('error');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMsg('تم رفض إذن الكاميرا. يرجى السماح بالوصول للكاميرا من إعدادات المتصفح ثم المحاولة مجدداً.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMsg('لم يتم العثور على كاميرا متصلة بهذا الجهاز.');
        } else {
          setErrorMsg('تعذّر تشغيل الكاميرا. تأكد من عدم استخدامها في تطبيق آخر.');
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [selectedDeviceId, retryNonce, triggerScanFeedback]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleZoomChange = async (nextZoom: number) => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !zoomCaps) return;
    const clamped = Math.max(zoomCaps.min, Math.min(zoomCaps.max, nextZoom));
    setZoomValue(clamped);
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
      });
    } catch {
      // ignore unsupported zoom steps
    }
  };

  const handleTapToFocus = () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    const caps = (
      typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
    ) as MediaTrackCapabilities & { focusMode?: string[] };
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      track
        .applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        })
        .catch(() => {});
    }
  };

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const currentId = selectedDeviceId || activeDeviceIdRef.current;
    const idx = devices.findIndex((d) => d.deviceId === currentId);
    const nextDevice = devices[(idx + 1) % devices.length];
    if (nextDevice) {
      setSelectedDeviceId(nextDevice.deviceId);
    }
  };

  const frameBorderClass =
    flashState === 'ok'
      ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_24px_rgba(52,211,153,0.9)]'
      : flashState === 'miss'
      ? 'border-amber-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_20px_rgba(251,191,36,0.85)]'
      : 'border-teal-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.42)]';

  const zoomPresets = zoomCaps
    ? [1, 1.5, 2].filter((z) => z >= zoomCaps.min && z <= zoomCaps.max)
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="مسح الباركود بالكاميرا"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">مسح الباركود بالكاميرا</h3>
                {scanCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold tabular-nums">
                    +{scanCount}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">EAN-13 / UPC / Code-128 / QR / باركود الميزان</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الماسح الضوئي"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Viewport (tap to re-focus) */}
        <div
          onClick={handleTapToFocus}
          className="relative bg-slate-950 aspect-[4/3] w-full overflow-hidden flex items-center justify-center cursor-pointer select-none"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover ${status === 'active' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Targeting frame overlay matching ROI scan zone */}
          {status === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                className={`relative w-[84%] h-[58%] border-2 rounded-2xl transition-colors duration-150 ${frameBorderClass}`}
              >
                <div
                  className={`absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 animate-pulse ${
                    flashState === 'ok'
                      ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                      : 'bg-rose-500/90 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
                  }`}
                />
              </div>
            </div>
          )}

          {/* Quick Zoom Presets for small barcodes */}
          {status === 'active' && zoomPresets.length > 1 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-2.5 right-2.5 flex items-center gap-1 rounded-xl bg-slate-950/65 backdrop-blur-sm p-1 text-[11px] font-bold text-white"
            >
              <ZoomIn className="w-3.5 h-3.5 mx-0.5 text-teal-300" />
              {zoomPresets.map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => void handleZoomChange(z)}
                  className={`px-2 py-0.5 rounded-lg tabular-nums transition-colors ${
                    Math.abs(zoomValue - z) < 0.2
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-200 hover:bg-white/15'
                  }`}
                >
                  {z}×
                </button>
              ))}
            </div>
          )}

          {status === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-200 text-xs">
              <ScanLine className="w-8 h-8 text-teal-400 animate-pulse" />
              <span>جاري تشغيل الكاميرا السريعة...</span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-white">
              <Camera className="w-9 h-9 text-rose-400" />
              <p className="text-xs leading-relaxed text-slate-200">{errorMsg}</p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRetryNonce((n) => n + 1);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs font-semibold"
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {/* Last scanned badge */}
          {lastScannedCode && status === 'active' && (
            <div
              className={`absolute bottom-3 inset-x-3 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 backdrop-blur-md ${
                lastScannedMatched
                  ? 'bg-emerald-600/90 text-white'
                  : 'bg-amber-600/90 text-white'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {lastScannedMatched ? 'تمت الإضافة للسلة' : 'غير موجود في هذا الفرع'}
                </span>
              </span>
              <span dir="ltr" className="font-mono-tabular shrink-0">{lastScannedCode}</span>
            </div>
          )}
        </div>

        {/* Controls Footer */}
        <div className="p-3.5 space-y-3 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={continuous}
                onChange={(e) => setContinuous(e.target.checked)}
                className="accent-teal-700 w-4 h-4"
              />
              <span>مسح متعدد (إبقاء الكاميرا مفتوحة)</span>
            </label>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSoundEnabled((v) => !v)}
                title={soundEnabled ? 'كتم صوت المسح' : 'تفعيل صوت المسح'}
                aria-label={soundEnabled ? 'كتم صوت المسح' : 'تفعيل صوت المسح'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {soundEnabled ? <Volume2 className="w-4 h-4 text-teal-700 dark:text-teal-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
              </button>

              {torchSupported && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  title={torchOn ? 'إطفاء الفلاش' : 'تشغيل الفلاش'}
                  aria-label={torchOn ? 'إطفاء الفلاش' : 'تشغيل الفلاش'}
                  className={`p-2 rounded-lg border transition-colors ${
                    torchOn
                      ? 'border-amber-500 bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
                </button>
              )}

              {devices.length > 1 && (
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  title="تبديل الكاميرا"
                  aria-label="تبديل الكاميرا"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>تبديل</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-bold transition-colors"
          >
            إغلاق الكاميرا
          </button>
        </div>
      </div>
    </div>
  );
};
