import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';

interface BarcodeSvgProps {
  value: string;
  format?: 'CODE128' | 'CODE39' | 'EAN13' | 'EAN8' | 'UPC' | 'QR' | 'DATAMATRIX' | 'GS1_128';
  height?: number;
  width?: number;
  displayValue?: boolean;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  className?: string;
}

export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({
  value,
  format = 'CODE128',
  height = 38,
  width = 1.6,
  displayValue = true,
  fontSize = 11,
  fontFamily,
  fontWeight,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isQr = format === 'QR' || format === 'DATAMATRIX';

  useEffect(() => {
    if (!value) return;
    if (isQr) {
      if (canvasRef.current) {
        QRCode.toCanvas(canvasRef.current, value, {
          width: Math.max(48, height * 1.4),
          margin: 1,
          color: { dark: '#0F172A', light: '#FFFFFF' },
        }).catch(() => {});
      }
      return;
    }

    if (svgRef.current) {
      let jsFormat = 'CODE128';
      if (format === 'EAN13' && /^\d{12,13}$/.test(value)) jsFormat = 'EAN13';
      else if (format === 'EAN8' && /^\d{7,8}$/.test(value)) jsFormat = 'EAN8';
      else if (format === 'CODE39') jsFormat = 'CODE39';
      else if (format === 'UPC' && /^\d{11,12}$/.test(value)) jsFormat = 'UPC';

      try {
        JsBarcode(svgRef.current, value, {
          format: jsFormat,
          width,
          height,
          displayValue,
          fontSize,
          ...(fontFamily ? { font: fontFamily } : {}),
          ...(fontWeight === 'bold' ? { fontOptions: 'bold' } : {}),
          margin: 2,
          background: 'transparent',
          lineColor: '#0F172A',
        });
      } catch {
        try {
          JsBarcode(svgRef.current, value, {
            format: 'CODE128',
            width,
            height,
            displayValue,
            fontSize,
            ...(fontFamily ? { font: fontFamily } : {}),
            ...(fontWeight === 'bold' ? { fontOptions: 'bold' } : {}),
            margin: 2,
            background: 'transparent',
            lineColor: '#0F172A',
          });
        } catch {
          // ignore invalid string
        }
      }
    }
  }, [value, format, height, width, displayValue, fontSize, fontFamily, fontWeight, isQr]);

  if (isQr) {
    return <canvas ref={canvasRef} className={className} />;
  }
  return <svg ref={svgRef} className={className} />;
};
