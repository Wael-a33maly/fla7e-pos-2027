import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Delete,
  KeyRound,
  Lock,
  ShieldCheck,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { ROLE_LABELS } from '../services/permissions';
import { RoleKey } from '../types/pos';

interface LoginModalProps {
  onSuccess: () => void;
}

interface CandidateUser {
  id: string;
  name: string;
  role: RoleKey;
  branchId: string;
}

const PIN_MAX_LENGTH = 8;
const PIN_MIN_LENGTH = 4;

export const LoginModal: React.FC<LoginModalProps> = ({ onSuccess }) => {
  const { users, currentTenant, branches, login, isOnline } = usePos();
  const [pin, setPin] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [lockSeconds, setLockSeconds] = useState<number>(0);
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [candidates, setCandidates] = useState<CandidateUser[] | null>(null);
  const [verifiedName, setVerifiedName] = useState<string>('');

  // Lockout countdown timer
  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((prev) => {
        if (prev <= 1) {
          setError('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSeconds]);

  const completeLogin = useCallback(
    (userId: string, displayName: string) => {
      setVerifiedName(displayName);
      setError('');
      setFailedAttempts(0);
      window.setTimeout(() => {
        login(userId);
        onSuccess();
      }, 280);
    },
    [login, onSuccess]
  );

  const submitPin = useCallback(
    async (pinValue: string, chosenUserId?: string) => {
      const cleanPin = pinValue.trim();
      if (lockSeconds > 0 || isSubmitting) return;
      if (cleanPin.length < PIN_MIN_LENGTH) {
        setError(`يرجى إدخال ${PIN_MIN_LENGTH} أرقام على الأقل من رمز الدخول السريع.`);
        return;
      }

      setIsSubmitting(true);
      setError('');

      try {
        if (isOnline) {
          const res = await fetch('/api/v1/auth/verify-pin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tenantId: currentTenant.id,
              userId: chosenUserId,
              pinCode: cleanPin,
            }),
          });
          const data = (await res.json().catch(() => null)) as {
            success?: boolean;
            code?: string;
            message?: string;
            retryAfterSeconds?: number;
            remainingAttempts?: number;
            needsUserChoice?: boolean;
            candidates?: CandidateUser[];
            user?: { id: string; name: string };
          } | null;

          if (!res.ok || !data?.success) {
            if (data?.code === 'PIN_LOCKED' && data.retryAfterSeconds) {
              setLockSeconds(data.retryAfterSeconds);
            }
            setError(data?.message || 'الرمز السريع غير صحيح. حاول مرة أخرى.');
            setPin('');
            setCandidates(null);
            return;
          }

          if (data.needsUserChoice && Array.isArray(data.candidates) && data.candidates.length > 1) {
            setCandidates(data.candidates);
            return;
          }

          if (data.user) {
            completeLogin(data.user.id, data.user.name);
            return;
          }
        }

        // Offline fallback (strictly checks local user PIN without any master bypass)
        const scoped = users.filter(
          (u) => u.active !== false && u.pinCode && String(u.pinCode).trim() === cleanPin
        );
        const matches = chosenUserId ? scoped.filter((u) => u.id === chosenUserId) : scoped;

        if (matches.length === 0) {
          const nextFail = failedAttempts + 1;
          setFailedAttempts(nextFail);
          if (nextFail >= 5) {
            setLockSeconds(120);
            setFailedAttempts(0);
            setError('تم قفل الدخول مؤقتاً لمدة دقيقتين بعد 5 محاولات خاطئة.');
          } else {
            setError(`الرمز السريع غير صحيح (${5 - nextFail} محاولات متبقية).`);
          }
          setPin('');
          setCandidates(null);
          return;
        }

        if (matches.length > 1 && !chosenUserId) {
          setCandidates(
            matches.map((u) => ({
              id: u.id,
              name: u.name,
              role: u.role,
              branchId: u.branchId,
            }))
          );
          return;
        }

        completeLogin(matches[0].id, matches[0].name);
      } catch {
        setError('تعذر التحقق من الاتصال بالخادم، يرجى المحاولة مرة أخرى.');
      } finally {
        setIsSubmitting(false);
      }
    },
    [completeLogin, currentTenant.id, failedAttempts, isOnline, isSubmitting, lockSeconds, users]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (lockSeconds > 0 || isSubmitting || verifiedName) return;
      setError('');
      setCandidates(null);
      setPin((prev) => (prev.length >= PIN_MAX_LENGTH ? prev : prev + digit));
    },
    [isSubmitting, lockSeconds, verifiedName]
  );

  const handleBackspace = useCallback(() => {
    if (lockSeconds > 0 || isSubmitting || verifiedName) return;
    setError('');
    setCandidates(null);
    setPin((prev) => prev.slice(0, -1));
  }, [isSubmitting, lockSeconds, verifiedName]);

  const handleClear = useCallback(() => {
    if (lockSeconds > 0 || isSubmitting || verifiedName) return;
    setError('');
    setCandidates(null);
    setPin('');
  }, [isSubmitting, lockSeconds, verifiedName]);

  // Full physical keyboard support (0-9, Backspace, Escape, Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lockSeconds > 0 || verifiedName) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      } else if (e.key === 'Enter' && pin.length >= PIN_MIN_LENGTH) {
        e.preventDefault();
        submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleBackspace, handleClear, handleDigit, lockSeconds, pin, submitPin, verifiedName]);

  const branchNameById = (branchId: string) => {
    if (branchId === 'all') return 'جميع الفروع';
    return branches.find((b) => b.id === branchId)?.name || 'فرع رئيسي';
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 overflow-y-auto"
    >
      {/* Subtle ambient light accents */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-teal-500/15 blur-3xl" />
        <div className="absolute -bottom-28 -left-24 w-96 h-96 rounded-full bg-emerald-500/10 blur-3xl" />
      </div>

      <div className="relative w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-3xl overflow-hidden shadow-2xl border border-white/10 bg-white dark:bg-slate-900 my-auto">
        {/* Brand Side Panel */}
        <div className="md:col-span-5 relative bg-gradient-to-b from-teal-700 via-teal-800 to-slate-900 text-white p-8 flex flex-col justify-between overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-10">
            <div className="absolute top-8 left-8 w-36 h-36 rounded-full border border-white" />
            <div className="absolute bottom-12 right-6 w-52 h-52 rounded-full border border-white" />
          </div>

          <div className="relative z-10 space-y-5">
            <div className="flex items-center gap-3.5">
              {currentTenant.settings.logoDataUrl ? (
                <div className="w-14 h-14 rounded-2xl bg-white p-1.5 shadow-lg shrink-0 flex items-center justify-center">
                  <img
                    src={currentTenant.settings.logoDataUrl}
                    alt={currentTenant.name}
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/25 backdrop-blur flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-7 h-7 text-white" />
                </div>
              )}
              <div className="min-w-0">
                <h1 className="text-xl font-black tracking-tight truncate">{currentTenant.name}</h1>
                {currentTenant.settings.companyNameEn && (
                  <p className="text-xs text-teal-100/80 truncate" dir="ltr">
                    {currentTenant.settings.companyNameEn}
                  </p>
                )}
              </div>
            </div>

            <div className="pt-4 space-y-3">
              <h2 className="text-2xl font-black leading-snug">
                دخول سريع وآمن
                <br />
                بالرمز الشخصي فقط
              </h2>
              <p className="text-xs text-teal-50/80 leading-relaxed">
                أدخل رمز الدخول السريع (PIN) الذي قمت باختياره للوصول المباشر إلى حسابك وفروعك وصلاحياتك المعزولة بالكامل.
              </p>
            </div>
          </div>

          <div className="relative z-10 pt-8 space-y-3">
            <div className="flex items-center gap-2.5 text-xs text-teal-50/90">
              <span className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <span>تحقق محمي مع قفل تلقائي عند المحاولات الخاطئة</span>
            </div>
            <div className="flex items-center gap-2.5 text-xs text-teal-50/90">
              <span className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4" />
              </span>
              <span>فصل تام للمعاملات والصلاحيات بين المستخدمين</span>
            </div>
            {!isOnline && (
              <div className="rounded-xl bg-amber-500/20 border border-amber-300/30 px-3 py-2 text-[11px] font-bold text-amber-100">
                وضع العمل دون اتصال مفعّل — يتم التحقق محلياً
              </div>
            )}
          </div>
        </div>

        {/* PIN Entry Panel */}
        <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center bg-white dark:bg-slate-900">
          {verifiedName ? (
            <div className="py-12 text-center space-y-4">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-black text-slate-900 dark:text-slate-100">مرحباً، {verifiedName}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">جارٍ تجهيز مساحة العمل المعزولة الخاصة بك...</p>
              </div>
            </div>
          ) : candidates ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Users className="w-5 h-5 text-teal-600" />
                <h3 className="text-base font-black">اختر حسابك للمتابعة</h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يوجد أكثر من مستخدم نشط بنفس الرمز السريع، اختر حسابك (يفضّل تخصيص رمز فريد لكل موظف من شاشة المستخدمين).
              </p>
              <div className="space-y-2">
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => submitPin(pin, c.id)}
                    className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 dark:hover:border-teal-500 hover:bg-teal-50/50 dark:hover:bg-teal-950/30 p-4 text-right transition"
                  >
                    <div>
                      <div className="text-sm font-black text-slate-900 dark:text-slate-100">{c.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {ROLE_LABELS[c.role]} · {branchNameById(c.branchId)}
                      </div>
                    </div>
                    <ArrowLeft className="w-4 h-4 text-teal-600 shrink-0" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleClear}
                className="w-full py-2.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition"
              >
                إلغاء وإدخال رمز آخر
              </button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitPin(pin);
              }}
              className="max-w-sm mx-auto w-full space-y-5"
            >
              <div className="text-center space-y-1.5">
                <div className="w-11 h-11 mx-auto rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-100 dark:border-teal-900 flex items-center justify-center text-teal-700 dark:text-teal-400 mb-2">
                  <KeyRound className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-black text-slate-900 dark:text-slate-100">أدخل الرمز السريع (PIN)</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  استخدم لوحة الأرقام أدناه أو لوحة المفاتيح للدخول المباشر
                </p>
              </div>

              {/* Masked PIN Dots Display */}
              <div
                dir="ltr"
                aria-label="الرمز السريع المدخل"
                className={`h-14 rounded-2xl border-2 flex items-center justify-center gap-3 px-4 transition-colors ${
                  error
                    ? 'border-rose-400 bg-rose-50/70 dark:bg-rose-950/30 dark:border-rose-700'
                    : lockSeconds > 0
                    ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-700'
                    : pin.length > 0
                    ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/30 dark:border-teal-500'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60'
                }`}
              >
                {pin.length === 0 ? (
                  <span className="text-xs font-semibold text-slate-400 tracking-wide">••••</span>
                ) : (
                  Array.from({ length: pin.length }).map((_, idx) => (
                    <span
                      key={idx}
                      className="w-3.5 h-3.5 rounded-full bg-teal-700 dark:bg-teal-400 shadow-sm transition-transform scale-100"
                    />
                  ))
                )}
              </div>

              {/* Feedback Message */}
              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {error}
                    {lockSeconds > 0 && ` (${lockSeconds} ث)`}
                  </span>
                </div>
              )}

              {/* Tactile Numeric Keypad */}
              <div dir="ltr" className="grid grid-cols-3 gap-2.5">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    disabled={lockSeconds > 0 || isSubmitting}
                    onClick={() => handleDigit(digit)}
                    className="h-14 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/50 hover:border-teal-400 dark:hover:border-teal-600 active:scale-[0.97] text-xl font-black tabular-nums text-slate-900 dark:text-slate-100 transition disabled:opacity-40"
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={lockSeconds > 0 || isSubmitting || pin.length === 0}
                  onClick={handleClear}
                  className="h-14 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 text-xs font-bold text-slate-500 transition disabled:opacity-40"
                >
                  مسح
                </button>
                <button
                  type="button"
                  disabled={lockSeconds > 0 || isSubmitting}
                  onClick={() => handleDigit('0')}
                  className="h-14 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/50 hover:border-teal-400 dark:hover:border-teal-600 active:scale-[0.97] text-xl font-black tabular-nums text-slate-900 dark:text-slate-100 transition disabled:opacity-40"
                >
                  0
                </button>
                <button
                  type="button"
                  disabled={lockSeconds > 0 || isSubmitting || pin.length === 0}
                  onClick={handleBackspace}
                  aria-label="حذف رقم"
                  className="h-14 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 transition disabled:opacity-40"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>

              <button
                type="submit"
                disabled={lockSeconds > 0 || isSubmitting || pin.length < PIN_MIN_LENGTH}
                className="w-full h-12 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-sm shadow-lg shadow-teal-900/15 transition flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <span>جارٍ التحقق...</span>
                ) : lockSeconds > 0 ? (
                  <span>مقفل مؤقتاً ({lockSeconds} ث)</span>
                ) : (
                  <>
                    <span>دخول للنظام</span>
                    <ArrowLeft className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
