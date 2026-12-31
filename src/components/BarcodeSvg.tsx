import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';

interface BarcodeSvgProps {
  value: string;
  format?: 'CODE128' | 'CODE39' | 'EAN13' | 'EAN8' | 'UPC' | 'QR' | 'DATAMATRIX' | 'GS1_128';
  height?: number;
  width?: number;
  boxWidthPx?: number;
  boxHeightPx?: number;
  dpi?: 203 | 300;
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
  boxWidthPx,
  boxHeightPx,
  dpi,
  displayValue = true,
  fontSize = 11,
  fontFamily,
  fontWeight,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isQr = format === 'QR' || format === 'DATAMATRIX';
  const hasBoundedBox = Boolean(boxWidthPx && boxHeightPx && boxWidthPx > 0 && boxHeightPx > 0);
  const qrCssSide = hasBoundedBox
    ? Math.max(16, Math.min(boxWidthPx!, boxHeightPx!))
    : Math.max(32, height * 1.4);

  useEffect(() => {
    if (!value) return;
    if (isQr) {
      if (canvasRef.current) {
        const dpiScale = dpi === 300 ? 300 / 96 : dpi === 203 ? 203 / 96 : 2;
        const renderPixels = Math.max(64, Math.min(800, Math.round(qrCssSide * Math.max(1.5, dpiScale))));
        QRCode.toCanvas(canvasRef.current, value, {
          width: renderPixels,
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

      const commonOptions = {
        width,
        height,
        displayValue,
        fontSize,
        ...(fontFamily ? { font: fontFamily } : {}),
        ...(fontWeight === 'bold' ? { fontOptions: 'bold' } : {}),
        margin: 2,
        background: 'transparent',
        lineColor: '#0F172A',
      };

      try {
        JsBarcode(svgRef.current, value, {
          format: jsFormat,
          ...commonOptions,
        });
      } catch {
        try {
          JsBarcode(svgRef.current, value, {
            format: 'CODE128',
            ...commonOptions,
          });
        } catch {
          // ignore invalid string
        }
      }

      const svg = svgRef.current;
      if (svg) {
        const attrW = parseFloat(svg.getAttribute('width') || '0');
        const attrH = parseFloat(svg.getAttribute('height') || '0');
        if (!svg.getAttribute('viewBox') && attrW > 0 && attrH > 0) {
          svg.setAttribute('viewBox', `0 0 ${attrW} ${attrH}`);
        }
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      }
    }
  }, [value, format, height, width, qrCssSide, dpi, displayValue, fontSize, fontFamily, fontWeight, isQr]);

  if (isQr) {
    return (
      <canvas
        ref={canvasRef}
        className={className}
        style={{
          maxWidth: '100%',
          maxHeight: '100%',
          ...(hasBoundedBox ? { width: `${qrCssSide}px`, height: `${qrCssSide}px` } : {}),
          aspectRatio: '1 / 1',
          objectFit: 'contain',
          display: 'block',
        }}
      />
    );
  }
  return (
    <svg
      ref={svgRef}
      className={className}
      preserveAspectRatio="xMidYMid meet"
      style={{
        maxWidth: '100%',
        maxHeight: '100%',
        width: hasBoundedBox ? '100%' : 'auto',
        height: hasBoundedBox ? '100%' : 'auto',
        display: 'block',
      }}
    />
  );
};
