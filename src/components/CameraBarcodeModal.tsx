import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';

interface CameraBarcodeModalProps {
  onClose: () => void;
  onScan: (code: string) => boolean;
}

function playScanBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1480;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
    osc.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export const CameraBarcodeModal: React.FC<CameraBarcodeModalProps> = ({ onClose, onScan }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'active' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [continuous, setContinuous] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [lastScannedCode, setLastScannedCode] = useState<string>('');
  const [lastScannedMatched, setLastScannedMatched] = useState<boolean | null>(null);
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);

  const continuousRef = useRef(continuous);
  const soundEnabledRef = useRef(soundEnabled);
  continuousRef.current = continuous;
  soundEnabledRef.current = soundEnabled;

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const stopStream = () => {
      if (controlsRef.current) {
        try {
          controlsRef.current.stop();
        } catch {
          // ignore
        }
        controlsRef.current = null;
      }
      const video = videoRef.current;
      if (video && video.srcObject) {
        const stream = video.srcObject as MediaStream;
        stream.getTracks().forEach((t) => t.stop());
        video.srcObject = null;
      }
      setTorchOn(false);
      setTorchSupported(false);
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
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled) return;

        const reader = new BrowserMultiFormatReader();

        // Start with rear camera preference or explicitly selected deviceId
        const constraints: MediaStreamConstraints = selectedDeviceId
          ? { video: { deviceId: { exact: selectedDeviceId } }, audio: false }
          : {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            };

        const videoEl = videoRef.current;
        if (!videoEl || cancelled) return;

        const controls = await reader.decodeFromConstraints(constraints, videoEl, (result) => {
          if (cancelled || !result) return;
          const code = result.getText()?.trim();
          if (!code) return;
          const now = Date.now();
          if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1400) {
            return;
          }
          lastScanRef.current = { code, at: now };

          const matched = onScanRef.current(code);
          setLastScannedCode(code);
          setLastScannedMatched(matched);
          if (soundEnabledRef.current) {
            playScanBeep();
          }
          if (!continuousRef.current && matched) {
            stopStream();
            onCloseRef.current();
          }
        });

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setStatus('active');

        // Check torch capability on active video track
        const activeStream = videoEl.srcObject as MediaStream | null;
        const track = activeStream?.getVideoTracks?.()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        }

        // Populate camera device list after permission is granted
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
          if (!cancelled) {
            setDevices(videoInputs);
            if (!selectedDeviceId && track?.getSettings?.().deviceId) {
              setSelectedDeviceId(track.getSettings().deviceId || '');
            }
          }
        } catch {
          // ignore device list errors
        }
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

    startScanner();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [selectedDeviceId]);

  const handleToggleTorch = async () => {
    const videoEl = videoRef.current;
    const track = (videoEl?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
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

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const idx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextDevice = devices[(idx + 1) % devices.length];
    if (nextDevice) {
      setSelectedDeviceId(nextDevice.deviceId);
    }
  };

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
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">مسح الباركود بالكاميرا</h3>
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

        {/* Camera Viewport */}
        <div className="relative bg-slate-950 aspect-[4/3] w-full overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover ${status === 'active' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Targeting frame overlay */}
          {status === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative w-3/4 h-1/2 border-2 border-teal-400/90 rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]">
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-rose-500/90 shadow-[0_0_8px_rgba(244,63,94,0.8)] animate-pulse" />
              </div>
            </div>
          )}

          {status === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-200 text-xs">
              <ScanLine className="w-8 h-8 text-teal-400 animate-pulse" />
              <span>جاري تشغيل الكاميرا...</span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-white">
              <Camera className="w-9 h-9 text-rose-400" />
              <p className="text-xs leading-relaxed text-slate-200">{errorMsg}</p>
              <button
                type="button"
                onClick={() => setSelectedDeviceId((prev) => prev || '')}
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
