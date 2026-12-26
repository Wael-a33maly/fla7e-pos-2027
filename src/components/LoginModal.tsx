import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  findMatchingOfflineUsers,
  resolveEffectiveUserAuthMode,
  saveOfflineCredentialVerifier,
} from '../services/offlineAuth';
import { ROLE_LABELS } from '../services/permissions';
import { RoleKey, UserAuthMode } from '../types/pos';

interface LoginModalProps {
  onSuccess: () => void;
}

interface CandidateUser {
  id: string;
  name: string;
  role: RoleKey;
  branchId: string;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onSuccess }) => {
  const { users, currentTenant, branches, deviceId, login, isOnline } = usePos();
  const [credential, setCredential] = useState<string>('');
  const [showCredential, setShowCredential] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [lockSeconds, setLockSeconds] = useState<number>(0);
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [candidates, setCandidates] = useState<CandidateUser[] | null>(null);
  const [verifiedName, setVerifiedName] = useState<string>('');

  const tenantSupportsPassword = useMemo(
    () =>
      users.some((u) => {
        if (u.active === false) return false;
        const m = resolveEffectiveUserAuthMode(u);
        return m === 'password' || m === 'both';
      }),
    [users]
  );

  const isDigitsOnly = /^\d+$/.test(credential);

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
    (userId: string, displayName: string, serverSessionId?: string) => {
      setVerifiedName(displayName);
      setError('');
      setFailedAttempts(0);
      window.setTimeout(() => {
        login(userId, serverSessionId);
        onSuccess();
      }, 260);
    },
    [login, onSuccess]
  );

  const submitCredential = useCallback(
    async (rawSecret: string, chosenUserId?: string) => {
      if (lockSeconds > 0 || isSubmitting) return;
      if (rawSecret.length === 0) {
        setError(tenantSupportsPassword ? 'يرجى إدخال رمز الدخول أو كلمة المرور' : 'أدخل رمز الدخول');
        return;
      }

      setIsSubmitting(true);
      setError('');

      try {
        if (isOnline) {
          const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
          const browserHint = ua.includes('Edg')
            ? 'Edge'
            : ua.includes('Chrome')
            ? 'Chrome'
            : ua.includes('Firefox')
            ? 'Firefox'
            : ua.includes('Safari')
            ? 'Safari'
            : 'متصفح';
          const res = await fetch('/api/v1/auth/verify-pin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tenantId: currentTenant.id,
              userId: chosenUserId,
              credential: rawSecret,
              pinCode: rawSecret,
              password: rawSecret,
              issueSession: true,
              deviceId,
              deviceLabel: `${browserHint} · ${deviceId}`,
            }),
          });
          const data = (await res.json().catch(() => null)) as {
            success?: boolean;
            code?: string;
            message?: string;
            retryAfterSeconds?: number;
            needsUserChoice?: boolean;
            candidates?: CandidateUser[];
            user?: { id: string; name: string; authMode?: UserAuthMode };
            session?: { sessionId?: string };
          } | null;

          if (!res.ok || !data?.success) {
            if (data?.code === 'PIN_LOCKED' && data.retryAfterSeconds) {
              setLockSeconds(data.retryAfterSeconds);
            }
            setError(data?.message || 'بيانات الدخول غير صحيحة');
            setCredential('');
            setCandidates(null);
            return;
          }

          if (data.needsUserChoice && Array.isArray(data.candidates) && data.candidates.length > 1) {
            setCandidates(data.candidates);
            return;
          }

          if (data.user) {
            await saveOfflineCredentialVerifier(data.user.id, rawSecret, {
              authMode: data.user.authMode,
            });
            completeLogin(data.user.id, data.user.name, data.session?.sessionId);
            return;
          }
        }

        const matches = await findMatchingOfflineUsers(users, rawSecret, chosenUserId);

        if (matches.length === 0) {
          const nextFail = failedAttempts + 1;
          setFailedAttempts(nextFail);
          if (nextFail >= 5) {
            setLockSeconds(120);
            setFailedAttempts(0);
            setError('تم قفل الدخول مؤقتاً');
          } else {
            setError(`بيانات الدخول غير صحيحة (${5 - nextFail} متبقية)`);
          }
          setCredential('');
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
        setError('تعذر الاتصال بالخادم');
      } finally {
        setIsSubmitting(false);
      }
    },
    [completeLogin, currentTenant.id, deviceId, failedAttempts, isOnline, isSubmitting, lockSeconds, tenantSupportsPassword, users]
  );

  const branchNameById = (branchId: string) => {
    if (branchId === 'all') return 'جميع الفروع';
    return branches.find((b) => b.id === branchId)?.name || 'فرع رئيسي';
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto bg-gradient-to-br from-slate-950 via-teal-950 to-slate-900"
    >
      {/* Ambient refraction orbs behind frosted glass */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-28 right-[12%] w-[28rem] h-[28rem] rounded-full bg-teal-400/25 blur-3xl" />
        <div className="absolute -bottom-32 left-[10%] w-[26rem] h-[26rem] rounded-full bg-emerald-400/20 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[34rem] h-[34rem] rounded-full bg-sky-400/10 blur-3xl" />
      </div>

      {/* Single Frosted Glass Card */}
      <div className="relative w-full max-w-sm rounded-3xl border border-white/25 bg-white/10 backdrop-blur-2xl shadow-[0_28px_80px_rgba(0,0,0,0.45)] p-8 text-white my-auto">
        <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/50 to-transparent" />

        {verifiedName ? (
          <div className="py-8 text-center space-y-4">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-400/20 border border-emerald-300/40 backdrop-blur-md flex items-center justify-center text-emerald-200">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">{verifiedName}</h2>
          </div>
        ) : candidates ? (
          <div className="space-y-4">
            <div className="flex items-center justify-center gap-2 text-white">
              <Users className="w-5 h-5 text-teal-200" />
              <h2 className="text-base font-bold">اختر الحساب</h2>
            </div>
            <div className="space-y-2.5">
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => submitCredential(credential, c.id)}
                  className="w-full flex items-center justify-between gap-3 rounded-2xl border border-white/20 bg-white/10 hover:bg-white/20 px-4 py-3.5 text-right transition duration-150 disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{c.name}</div>
                    <div className="text-xs text-white/70 mt-0.5 truncate">
                      {ROLE_LABELS[c.role]} · {branchNameById(c.branchId)}
                    </div>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-teal-200 shrink-0" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setCandidates(null);
                setCredential('');
                setError('');
              }}
              className="w-full py-2 text-xs font-semibold text-white/70 hover:text-white transition"
            >
              رجوع
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitCredential(credential);
            }}
            className="space-y-6"
          >
            {/* Minimal Brand Header */}
            <div className="flex flex-col items-center text-center gap-3">
              {currentTenant.settings.logoDataUrl ? (
                <div className="w-16 h-16 rounded-2xl bg-white/90 p-2 shadow-lg flex items-center justify-center">
                  <img
                    src={currentTenant.settings.logoDataUrl}
                    alt={currentTenant.name}
                    className="w-full h-full object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-white/15 border border-white/30 backdrop-blur-md flex items-center justify-center shadow-lg">
                  <ShoppingBag className="w-8 h-8 text-white" />
                </div>
              )}
              <h1 className="text-xl font-bold tracking-tight text-white truncate max-w-full">
                {currentTenant.name}
              </h1>
            </div>

            {/* Unified Credential Input (PIN or Password of any length/symbols/language) */}
            <div className="space-y-2.5">
              <div className="relative">
                <input
                  type={showCredential ? 'text' : 'password'}
                  inputMode={tenantSupportsPassword ? 'text' : 'numeric'}
                  autoComplete="current-password"
                  autoFocus
                  disabled={lockSeconds > 0 || isSubmitting}
                  value={credential}
                  onChange={(e) => {
                    setError('');
                    setCandidates(null);
                    setCredential(e.target.value);
                  }}
                  placeholder={tenantSupportsPassword ? 'أدخل رمز PIN أو كلمة المرور' : '••••••'}
                  aria-label={tenantSupportsPassword ? 'رمز الدخول أو كلمة المرور' : 'رمز الدخول'}
                  dir="auto"
                  className={`w-full h-13 rounded-2xl border border-white/25 bg-white/10 focus:bg-white/15 focus:border-teal-300/70 focus:outline-none focus:ring-2 focus:ring-teal-300/30 px-12 text-center font-bold text-white placeholder:text-white/45 transition disabled:opacity-50 ${
                    credential.length === 0
                      ? 'text-sm tracking-normal'
                      : showCredential && !isDigitsOnly
                      ? 'text-base tracking-normal'
                      : isDigitsOnly && credential.length <= 10
                      ? 'text-xl tracking-[0.4em] tabular-nums'
                      : 'text-base tracking-[0.15em]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowCredential((v) => !v)}
                  aria-label={showCredential ? 'إخفاء رمز الدخول' : 'إظهار رمز الدخول'}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-white/65 hover:text-white transition"
                >
                  {showCredential ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {error && (
                <div className="flex items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 border border-rose-300/35 px-3 py-2 text-xs font-semibold text-rose-100">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {error}
                    {lockSeconds > 0 && ` (${lockSeconds} ث)`}
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={lockSeconds > 0 || isSubmitting || credential.length === 0}
              className="w-full h-12 rounded-2xl bg-teal-500/90 hover:bg-teal-400 active:scale-[0.99] disabled:bg-white/15 disabled:text-white/45 text-white font-bold text-sm border border-white/20 shadow-lg shadow-teal-950/40 transition duration-150 flex items-center justify-center gap-2"
            >
              {isSubmitting ? (
                <span>جارٍ الدخول...</span>
              ) : lockSeconds > 0 ? (
                <span className="tabular-nums">{lockSeconds} ث</span>
              ) : (
                <>
                  <span>دخول</span>
                  <ArrowLeft className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
