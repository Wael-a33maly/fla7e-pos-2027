import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Copy,
  FileDown,
  Loader2,
  Mail,
  MessageCircle,
  Share2,
} from 'lucide-react';
import {
  downloadPdfBlob,
  generateElementPdf,
  sharePdfDocument,
  sharePdfViaEmail,
  sharePdfViaWhatsApp,
  withElectronicReviewNotice,
  type GeneratedPdfResult,
  type PdfShareOptions,
} from '../../utils/pdfShare';
import { buildWhatsAppShareUrl, copyTextToClipboard } from '../../utils/shareDocument';

interface PdfShareMenuProps {
  /** Ref pointing to the exact printable DOM element to convert to PDF */
  targetRef: React.RefObject<HTMLElement | null>;
  /** Output filename without .pdf */
  filename: string;
  /** Human-readable document title */
  title: string;
  /** Plain-text summary included alongside the PDF share */
  shareText: string;
  /** Optional customer/supplier phone for WhatsApp share */
  phone?: string;
  /** Optional customer/supplier email for Email share */
  email?: string;
  /** Paper layout format */
  format?: PdfShareOptions['format'];
  /** Optional custom PDF generator (e.g., row-aware paginated A4 statement PDF) */
  customGeneratePdf?: () => Promise<GeneratedPdfResult>;
  /** Optional custom button label */
  label?: string;
  /** Compact icon/text styling */
  compact?: boolean;
  /** Optional extra classes on trigger button */
  className?: string;
  /** Toast notifier from PosContext */
  notify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PdfShareMenu: React.FC<PdfShareMenuProps> = ({
  targetRef,
  filename,
  title,
  shareText,
  phone,
  email,
  format = 'a4',
  customGeneratePdf,
  label = 'مشاركة PDF',
  compact = false,
  className = '',
  notify,
}) => {
  const [open, setOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const triggerWrapRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerWrapRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.min(264, window.innerWidth - 24);
    const estHeight = 320;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    // Clamp horizontally within viewport with 12px margin
    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuWidth - 12);
    }
    if (left < 12) left = 12;

    // Prefer opening upward if inside a bottom footer or space below is tight
    const openUp = spaceBelow < estHeight && spaceAbove >= spaceBelow;
    if (openUp) {
      setCoords({
        bottom: Math.max(12, window.innerHeight - rect.top + 6),
        left,
        maxHeight: Math.max(180, spaceAbove - 8),
      });
    } else {
      setCoords({
        top: Math.max(12, rect.bottom + 6),
        left,
        maxHeight: Math.max(180, spaceBelow - 8),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerWrapRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleReposition = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const ensureElement = (): HTMLElement | null => {
    const el = targetRef.current;
    if (!el) {
      notify?.('error', 'تعذر العثور على معاينة المستند لإنشاء ملف PDF.');
      return null;
    }
    return el;
  };

  const runAction = async (actionKey: string, fn: (el: HTMLElement | null) => Promise<void>) => {
    const el = customGeneratePdf ? targetRef.current : ensureElement();
    if (!customGeneratePdf && !el) return;
    setBusyAction(actionKey);
    try {
      await fn(el);
      setOpen(false);
    } catch (err) {
      console.error('PDF share failed:', err);
      notify?.('error', 'حدث خطأ أثناء إنشاء ملف PDF. يرجى المحاولة مرة أخرى.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleNativeCustomShare = async (result: GeneratedPdfResult) => {
    const textWithNotice = withElectronicReviewNotice(shareText);
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
      share?: (data?: ShareData) => Promise<void>;
    };
    const canShareFile =
      typeof nav.share === 'function' &&
      typeof nav.canShare === 'function' &&
      (() => {
        try {
          return nav.canShare({ files: [result.file] });
        } catch {
          return false;
        }
      })();
    if (canShareFile) {
      try {
        await nav.share({ title, text: textWithNotice, files: [result.file] });
        notify?.('success', 'تمت مشاركة ملف PDF بنجاح (نسخة إلكترونية للمراجعة فقط).');
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    downloadPdfBlob(result.blob, result.filename);
    const copied = await copyTextToClipboard(textWithNotice);
    notify?.(
      'success',
      copied
        ? `تم تنزيل ملف PDF (${result.filename}) ونسخ ملخص المستند لمشاركته فوراً.`
        : `تم تنزيل ملف PDF (${result.filename}) بنجاح (نسخة إلكترونية للمراجعة فقط).`
    );
  };

  const opts: PdfShareOptions = {
    filename,
    title,
    format,
    includeReviewNotice: true,
  };

  const isBusy = busyAction !== null;

  return (
    <div ref={triggerWrapRef} className="relative inline-flex no-print print:hidden">
      <button
        type="button"
        disabled={isBusy}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'
        } ${className}`}
        title="تصدير ومشاركة نسخة PDF احترافية (نسخة إلكترونية للمراجعة فقط)"
      >
        {isBusy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : (
          <Share2 className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{isBusy ? 'جارٍ إنشاء PDF...' : label}</span>
        <ChevronDown className={`w-3 h-3 shrink-0 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            dir="rtl"
            style={{
              position: 'fixed',
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              left: `${coords.left}px`,
              width: `${Math.min(264, window.innerWidth - 24)}px`,
              maxHeight: `${coords.maxHeight}px`,
              zIndex: 9999,
            }}
            className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-y-auto text-xs no-print print:hidden"
          >
            <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-900 dark:text-amber-200 leading-snug sticky top-0">
              نسخة إلكترونية للمراجعة فقط
              <span className="block text-[10px] font-normal text-amber-800/80 dark:text-amber-300/80">
                {customGeneratePdf
                  ? 'ملف PDF رسمي A4 متعدد الصفحات (دون قص الصفوف)'
                  : 'ملف PDF مطابق للشكل المطبوع وموسوم كنسخة مراجعة'}
              </span>
            </div>

            <div className="p-1.5 space-y-0.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runAction('download', async (el) => {
                    const res = customGeneratePdf
                      ? await customGeneratePdf()
                      : await generateElementPdf(el!, opts);
                    downloadPdfBlob(res.blob, res.filename);
                    notify?.('success', `تم تنزيل ${res.filename} (${res.pageCount} صفحة) — نسخة إلكترونية للمراجعة فقط.`);
                  })
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-right font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <FileDown className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <div>
                  <div>تنزيل ملف PDF</div>
                  <div className="text-[10px] font-normal text-slate-500">
                    {customGeneratePdf ? 'مستند A4 رسمي منسّق بالصفحات' : 'حفظ مطابق للمستند المطبوع'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runAction('native', async (el) => {
                    if (customGeneratePdf) {
                      const res = await customGeneratePdf();
                      await handleNativeCustomShare(res);
                    } else {
                      await sharePdfDocument({
                        sourceEl: el!,
                        options: opts,
                        shareText,
                        notify,
                      });
                    }
                  })
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-right font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Share2 className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                <div>
                  <div>مشاركة عبر التطبيقات</div>
                  <div className="text-[10px] font-normal text-slate-500">تليجرام، إيردروب، واتساب وغيرها</div>
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runAction('whatsapp', async (el) => {
                    if (customGeneratePdf) {
                      const textWithNotice = withElectronicReviewNotice(shareText);
                      const res = await customGeneratePdf();
                      downloadPdfBlob(res.blob, res.filename);
                      const a = document.createElement('a');
                      a.href = buildWhatsAppShareUrl(phone, textWithNotice);
                      a.target = '_blank';
                      a.rel = 'noopener noreferrer';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      notify?.('info', `تم تنزيل ${res.filename} — يرجى إرفاقه في رسالة واتساب المفتوحة.`);
                    } else {
                      await sharePdfViaWhatsApp({
                        sourceEl: el!,
                        options: opts,
                        shareText,
                        phone,
                        notify,
                      });
                    }
                  })
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-right font-semibold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
              >
                <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <div>واتساب (مع تنزيل PDF)</div>
                  <div className="text-[10px] font-normal text-slate-500">يفتح المحادثة ويحفظ الملف لإرفاقه</div>
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  runAction('email', async (el) => {
                    if (customGeneratePdf) {
                      const textWithNotice = withElectronicReviewNotice(shareText);
                      const res = await customGeneratePdf();
                      downloadPdfBlob(res.blob, res.filename);
                      const mailto = `mailto:${encodeURIComponent(email || '')}?subject=${encodeURIComponent(
                        `${title} — نسخة إلكترونية للمراجعة فقط`
                      )}&body=${encodeURIComponent(textWithNotice)}`;
                      const a = document.createElement('a');
                      a.href = mailto;
                      a.rel = 'noopener noreferrer';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      notify?.('info', `تم تنزيل ${res.filename} — يرجى إرفاقه بالبريد الإلكتروني.`);
                    } else {
                      await sharePdfViaEmail({
                        sourceEl: el!,
                        options: opts,
                        shareText,
                        email,
                        notify,
                      });
                    }
                  })
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-right font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Mail className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div>
                  <div>بريد إلكتروني (مع تنزيل PDF)</div>
                  <div className="text-[10px] font-normal text-slate-500">يفتح البريد ويحفظ الملف لإرفاقه</div>
                </div>
              </button>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(withElectronicReviewNotice(shareText));
                  notify?.(
                    ok ? 'success' : 'error',
                    ok ? 'تم نسخ ملخص المستند مع ملاحظة النسخة الإلكترونية.' : 'تعذر النسخ إلى الحافظة.'
                  );
                  setOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-right font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>نسخ الملخص النصي فقط</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
