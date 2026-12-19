import React from 'react';
import { Tenant } from '../types/pos';

interface CompanyDocumentHeaderProps {
  tenant: Tenant;
  subtitle?: string;
  branchLine?: string;
  compact?: boolean;
  showReceiptHeader?: boolean;
}

export const CompanyDocumentHeader: React.FC<CompanyDocumentHeaderProps> = ({
  tenant,
  subtitle,
  branchLine,
  compact = false,
  showReceiptHeader = false,
}) => {
  const {
    logoDataUrl,
    receiptHeader,
    companyAddress,
    companyPhone,
    companyEmail,
    companyTaxNumber,
    companyCommercialReg,
  } = tenant.settings;

  const metaParts: string[] = [];
  if (companyAddress) metaParts.push(companyAddress);
  if (companyPhone) metaParts.push(`هاتف: ${companyPhone}`);
  if (!compact && companyEmail) metaParts.push(companyEmail);

  const regParts: string[] = [];
  if (companyTaxNumber) regParts.push(`الرقم الضريبي: ${companyTaxNumber}`);
  if (companyCommercialReg) regParts.push(`السجل التجاري: ${companyCommercialReg}`);

  return (
    <div className={`text-center space-y-1 border-b border-dashed border-slate-300 ${compact ? 'pb-2.5' : 'pb-3'}`}>
      {logoDataUrl && (
        <div className="flex justify-center pb-1">
          <img
            src={logoDataUrl}
            alt={tenant.name}
            className={`${compact ? 'h-12 w-12' : 'h-16 w-16'} object-contain`}
          />
        </div>
      )}
      <div className={`${compact ? 'text-sm' : 'text-base'} font-bold text-slate-900`}>
        {tenant.name}
      </div>
      {showReceiptHeader && receiptHeader && (
        <div className="text-[11px] text-slate-600">{receiptHeader}</div>
      )}
      {branchLine && <div className="text-[11px] text-slate-600">{branchLine}</div>}
      {metaParts.length > 0 && (
        <div className="text-[10px] text-slate-500 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
          {metaParts.map((part, idx) => (
            <span key={idx}>{part}</span>
          ))}
        </div>
      )}
      {regParts.length > 0 && (
        <div className="text-[10px] text-slate-500 font-mono-tabular flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
          {regParts.map((part, idx) => (
            <span key={idx}>{part}</span>
          ))}
        </div>
      )}
      {subtitle && <div className="text-xs font-semibold text-slate-700 pt-0.5">{subtitle}</div>}
    </div>
  );
};
