import type { QrMatrix } from '@peaket/ds/RotatingQR';
import { totpSecretOf } from '@/shared/lib/otpauth';
import { setupQrOf } from './setup-qr';

/** 인증 앱에 넣을 값. 둘은 같은 내용이고, QR을 그리지 못하면 qr이 null이다 */
export interface TotpSetup {
  setupKey: string;
  qr: QrMatrix | null;
}

/** 서버가 준 등록 주소를 읽는다. 설정 키를 읽지 못하면 null이다 */
export async function totpSetupOf(otpauthUri: string): Promise<TotpSetup | null> {
  const setupKey = totpSecretOf(otpauthUri);
  return setupKey === '' ? null : { setupKey, qr: await setupQrOf(otpauthUri) };
}
