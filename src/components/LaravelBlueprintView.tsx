import React, { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import { LARAVEL_BLUEPRINT_SECTIONS } from '../data/laravelBlueprint';
import { usePos } from '../context/PosContext';

export const LaravelBlueprintView: React.FC = () => {
  const { can } = usePos();
  const [activeId, setActiveId] = useState(LARAVEL_BLUEPRINT_SECTIONS[0].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!can('settings.manage')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية الوصول إلى المعمارية التقنية</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية إدارة إعدادات النظام.</p>
      </div>
    );
  }

  const activeSection = LARAVEL_BLUEPRINT_SECTIONS.find((s) => s.id === activeId) || LARAVEL_BLUEPRINT_SECTIONS[0];

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const downloadFullBlueprint = () => {
    const md = LARAVEL_BLUEPRINT_SECTIONS.map(
      (s) => `## ${s.number}. ${s.title}\n\n${s.summary}\n\n\`\`\`\n${s.content}\n\`\`\`\n`
    ).join('\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mizan-pos-laravel-hostinger-blueprint.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            معمارية Laravel 11/12 وخطة النشر على هوستنجر المشتركة
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            المخرجات الهندسية الكاملة (1 إلى 10): قاعدة البيانات، المجلدات، RBAC، PWA، Push، الملصقات، API، الحزم، النشر، واختبارات القبول
          </p>
        </div>
        <button
          onClick={downloadFullBlueprint}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
        >
          <Download className="w-4 h-4" />
          <span>تنزيل المرجع الكامل (Markdown)</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-1">
          {LARAVEL_BLUEPRINT_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              onClick={() => setActiveId(sec.id)}
              className={`w-full text-right px-3 py-2.5 rounded-lg text-xs transition-colors flex items-start gap-2.5 ${
                sec.id === activeId
                  ? 'bg-teal-700 text-white font-semibold'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="font-mono-tabular opacity-75 shrink-0">{sec.number}.</span>
              <span className="leading-snug">{sec.title}</span>
            </button>
          ))}
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-teal-700" />
              <h2 className="font-bold text-sm">{activeSection.number}. {activeSection.title}</h2>
            </div>
            <button
              onClick={() => handleCopy(activeSection.id, activeSection.content)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {copiedId === activeSection.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === activeSection.id ? 'تم النسخ' : 'نسخ'}</span>
            </button>
          </div>
          <div className="p-4 space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">{activeSection.summary}</p>
            <pre
              dir="ltr"
              className="bg-slate-950 text-slate-100 font-mono-tabular text-xs p-4 rounded-xl overflow-x-auto leading-relaxed whitespace-pre-wrap"
            >
              {activeSection.content}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
