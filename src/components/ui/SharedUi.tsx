import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { STATUS_TONE_CLASSES, StatusTone } from '../../utils/statusConstants';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ComponentType<{ className?: string }>;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, icon: Icon, actions }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 no-print">
    <div>
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
        {Icon && <Icon className="w-6 h-6 text-teal-700 dark:text-teal-400 shrink-0" />}
        <span>{title}</span>
      </h1>
      {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: StatusTone;
}

const KPI_VALUE_COLOR: Record<StatusTone, string> = {
  neutral: 'text-slate-900 dark:text-slate-100',
  success: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-rose-600 dark:text-rose-400',
  info: 'text-sky-700 dark:text-sky-400',
  brand: 'text-teal-700 dark:text-teal-400',
};

export const KpiCard: React.FC<KpiCardProps> = ({ label, value, hint, tone = 'neutral' }) => (
  <div className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
    <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
    <div className={`text-xl font-bold tabular-nums mt-1 ${KPI_VALUE_COLOR[tone]}`}>{value}</div>
    {hint && <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">{hint}</div>}
  </div>
);

interface StatusBadgeProps {
  label: string;
  tone?: StatusTone;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ label, tone = 'neutral', className = '' }) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold whitespace-nowrap ${STATUS_TONE_CLASSES[tone]} ${className}`}
  >
    {label}
  </span>
);

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ComponentType<{ className?: string }>;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, icon: Icon, action }) => (
  <div className="py-10 px-4 text-center space-y-2">
    {Icon && (
      <div className="w-11 h-11 mx-auto rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
        <Icon className="w-5 h-5" />
      </div>
    )}
    <div className="text-sm font-bold text-slate-700 dark:text-slate-200">{title}</div>
    {description && <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">{description}</p>}
    {action && <div className="pt-2">{action}</div>}
  </div>
);

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  maxWidthClass?: string;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  maxWidthClass = 'max-w-lg',
  closeOnBackdrop = true,
  children,
  footer,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const focusTimer = window.setTimeout(() => {
      dialogRef.current?.focus();
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 no-print"
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className={`ui-glass-modal w-full ${maxWidthClass} max-h-[92dvh] rounded-xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl flex flex-col overflow-hidden focus:outline-none`}
      >
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <h3 id={titleId} className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-3.5 sm:p-5 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  danger = true,
  onConfirm,
  onCancel,
}) => (
  <Modal
    open={open}
    onClose={onCancel}
    title={title}
    maxWidthClass="max-w-sm"
    footer={
      <>
        <button
          type="button"
          onClick={onCancel}
          className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold text-white ${
            danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-700 hover:bg-teal-800'
          }`}
        >
          {confirmLabel}
        </button>
      </>
    }
  >
    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{message}</p>
  </Modal>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded-lg bg-slate-200/80 dark:bg-slate-800/80 ${className}`} aria-hidden="true" />
);

export const ViewSkeleton: React.FC = () => (
  <div className="space-y-4 py-1" aria-busy="true" aria-label="جارٍ تحميل الشاشة">
    <div className="flex items-center justify-between gap-4">
      <div className="space-y-2 w-64 max-w-full">
        <SkeletonBlock className="h-6 w-44" />
        <SkeletonBlock className="h-3.5 w-64" />
      </div>
      <div className="flex items-center gap-2">
        <SkeletonBlock className="h-9 w-24 rounded-xl" />
        <SkeletonBlock className="h-9 w-28 rounded-xl" />
      </div>
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
    </div>
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
      <SkeletonBlock className="h-8 w-full max-w-xs" />
      <SkeletonBlock className="h-10 w-full" />
      <SkeletonBlock className="h-10 w-full" />
      <SkeletonBlock className="h-10 w-full" />
      <SkeletonBlock className="h-10 w-5/6" />
    </div>
  </div>
);
