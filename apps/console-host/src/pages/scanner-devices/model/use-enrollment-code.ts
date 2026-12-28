// SCR-053 한 번만 보이는 등록 코드와 그 QR(d5 §7.11). 코드는 화면 상태에만 두고, 다른 기기를 고르거나 폐기하면 지운다.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { SCANNER_ORIGIN } from '@/shared/config/origins';
import { enrollmentUrl } from './devices';
import { type DeviceDesk, ops } from './use-device-desk';

export interface EnrollmentCode {
  deviceId: string;
  code: string;
  expiresAt: string;
}

export function useEnrollmentCode({ send }: DeviceDesk) {
  const [code, setCode] = useState<EnrollmentCode | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  /** 코드를 만들지 못한 까닭과 그 기기 */
  const [failure, setFailure] = useState<{ deviceId: string; text: string } | null>(null);

  useEffect(() => {
    if (!code) {
      setQr(null);
      return;
    }
    // 코드가 바뀌거나 화면을 떠난 뒤 늦게 온 QR 결과가 새 코드의 QR을 덮지 않게 막는다
    let live = true;
    void QRCode.toDataURL(enrollmentUrl(code.code, SCANNER_ORIGIN), { margin: 1, width: 180, errorCorrectionLevel: 'M' }).then(
      (url) => {
        if (live) setQr(url);
      },
      () => {
        if (live) setQr(null);
      },
    );
    return () => {
      live = false;
    };
  }, [code]);

  return {
    code,
    qr,
    failure,
    show: setCode,
    clear: () => {
      setCode(null);
      setFailure(null);
    },
    issue: async (deviceId: string) => {
      setFailure(null);
      const problem = await send(async () => {
        const { createOpsScannerDeviceEnrollmentCode } = await ops();
        const { data } = await createOpsScannerDeviceEnrollmentCode(deviceId);
        if (data.enrollmentCode && data.enrollmentCodeExpiresAt) setCode({ deviceId, code: data.enrollmentCode, expiresAt: data.enrollmentCodeExpiresAt });
      }, '등록 코드를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      if (problem) setFailure({ deviceId, text: problem });
    },
  };
}

export type Enrollment = ReturnType<typeof useEnrollmentCode>;
