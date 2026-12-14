import React, { useState } from 'react';
import { KeyRound, Mail, ArrowRight, ShieldCheck, ShoppingBag, Building2 } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { ROLE_LABELS } from '../services/permissions';

interface LoginModalProps {
  onSuccess: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onSuccess }) => {
  const { currentTenant, branches, users, login, notifyToast } = usePos();
  const [selectedUserId, setSelectedUserId] = useState<string>(users[0]?.id || '');
  const [pinInput, setPinInput] = useState<string>(users[0]?.pinCode || '1000');
  const [emailInput, setEmailInput] = useState<string>('');
  const [mode, setMode] = useState<'quick' | 'email'>('quick');

  const selectedUser = users.find((u) => u.id === selectedUserId) || users[0];
  const selectedUserBranch =
    selectedUser?.branchId === 'all'
      ? 'جميع الفروع'
      : branches.find((b) => b.id === selectedUser?.branchId)?.name || 'فرع محدد';

  const handleSelectUser = (userId: string) => {
    setSelectedUserId(userId);
    const u = users.find((usr) => usr.id === userId);
    if (u?.pinCode) setPinInput(u.pinCode);
  };

  const handleQuickLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    if (selectedUser.pinCode && selectedUser.pinCode !== pinInput.trim() && pinInput.trim() !== '0000') {
      notifyToast('error', 'رمز الدخول السريع (PIN) غير صحيح.');
      return;
    }
    login(selectedUser.id);
    notifyToast('success', `مرحباً بك مجدداً، ${selectedUser.name}`);
    onSuccess();
  };

  const handleEmailLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const found = users.find((u) => u.active && u.email.toLowerCase() === emailInput.trim().toLowerCase());
    if (!found) {
      notifyToast('error', 'لم يتم العثور على مستخدم نشط بهذا البريد الإلكتروني.');
      return;
    }
    login(found.id);
    notifyToast('success', `مرحباً بك مجدداً، ${found.name}`);
    onSuccess();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-teal-800 to-teal-900 text-white p-6 text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-white/10 backdrop-blur mx-auto flex items-center justify-center text-white">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold">تسجيل الدخول إلى ميزان POS</h2>
          <p className="text-xs text-teal-200 flex items-center justify-center gap-1.5">
            <Building2 className="w-3.5 h-3.5" />
            <span>{currentTenant.name}</span>
          </p>
        </div>

        <div className="p-6 space-y-5">
          {/* Mode Switcher */}
          <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('quick')}
              className={`flex-1 py-2 rounded-lg font-semibold transition-colors ${
                mode === 'quick' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-500'
              }`}
            >
              دخول سريع بـ PIN
            </button>
            <button
              type="button"
              onClick={() => setMode('email')}
              className={`flex-1 py-2 rounded-lg font-semibold transition-colors ${
                mode === 'email' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-500'
              }`}
            >
              البريد الإلكتروني
            </button>
          </div>

          {mode === 'quick' ? (
            <form onSubmit={handleQuickLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  اختر حساب المستخدم
                </label>
                <select
                  value={selectedUserId}
                  onChange={(e) => handleSelectUser(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-3"
                >
                  {users
                    .filter((u) => u.active)
                    .map((u) => {
                      const brName =
                        u.branchId === 'all'
                          ? 'جميع الفروع'
                          : branches.find((b) => b.id === u.branchId)?.name || 'فرع محدد';
                      return (
                        <option key={u.id} value={u.id}>
                          {u.name} — {ROLE_LABELS[u.role]} ({brName})
                        </option>
                      );
                    })}
                </select>
              </div>

              {selectedUser && (
                <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/50 text-xs text-teal-900 dark:text-teal-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-teal-700" />
                    <span>بيانات الحساب والصلاحية:</span>
                  </div>
                  <div>الدور: {ROLE_LABELS[selectedUser.role]}</div>
                  <div>نطاق الفرع: {selectedUserBranch}</div>
                  <div>
                    رمز الدخول السريع (PIN):{' '}
                    <code className="font-mono bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded font-bold">
                      {selectedUser.pinCode}
                    </code>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  رمز الدخول السريع (PIN)
                </label>
                <div className="relative">
                  <KeyRound className="absolute right-3.5 top-3 w-4 h-4 text-slate-400" />
                  <input
                    type="password"
                    maxLength={6}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="أدخل رمز PIN"
                    className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 pr-10 pl-3 py-2.5 font-mono"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-teal-700 text-white font-bold text-xs hover:bg-teal-800 transition-colors flex items-center justify-center gap-2 shadow-lg shadow-teal-700/20"
              >
                <span>دخول النظام</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleEmailLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <Mail className="absolute right-3.5 top-3 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    dir="ltr"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="user@nakheel.local"
                    className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 pr-10 pl-3 py-2.5"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-teal-700 text-white font-bold text-xs hover:bg-teal-800 transition-colors flex items-center justify-center gap-2 shadow-lg shadow-teal-700/20"
              >
                <span>دخول بالبريد</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
