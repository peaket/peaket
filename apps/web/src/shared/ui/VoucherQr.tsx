'use client';
// 현장 수령 교환권 QR. 결제 결과와 주문 상세가 함께 쓴다(SCR-015, SCR-057)
import { useEffect, useState } from 'react';

/** 현장 수령 교환권 QR. 코드가 있으면 그린다. QR을 못 만들면 코드 글자만 남긴다 */
export function VoucherQr({ code }: { code: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((m) => m.toDataURL(code, { margin: 1, width: 160, errorCorrectionLevel: 'M' }))
      .then((url) => {
        if (live) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code]);
  if (!src) return null;
  return <img src={src} alt="현장 수령 교환권 QR" width={160} height={160} style={{ borderRadius: 'var(--r-md)', background: '#fff' }} />;
}
