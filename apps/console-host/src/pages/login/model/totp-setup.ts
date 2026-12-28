// 인증 앱에 등록할 값: QR 그림과 같은 내용의 설정 키. 초대 수락과 인증 앱 다시 등록이 함께 쓴다(SCR-028, ADR-0641 결정 5).
// 등록 주소에 비밀 키가 들어 있어 바깥 QR 서비스를 부르지 않고 브라우저 안에서 그린다.
import QRCode from 'qrcode';
import { setupKeyOf } from './invite';

/** 등록 QR의 한 변(px). 그림을 만드는 크기와 그리는 크기가 같아야 흐려지지 않는다 */
export const ENROLLMENT_QR_PX = 220;

export interface TotpEnrollment {
  /** 읽지 못하면 null */
  key: string | null;
  /** data: 그림 주소. 그리지 못하면 null이고 설정 키로 등록한다 */
  qr: string | null;
}

export async function totpEnrollmentOf(otpauthUri: string): Promise<TotpEnrollment> {
  const qr = await QRCode.toDataURL(otpauthUri, { margin: 1, width: ENROLLMENT_QR_PX, errorCorrectionLevel: 'M' }).catch(() => null);
  return { key: setupKeyOf(otpauthUri), qr };
}
