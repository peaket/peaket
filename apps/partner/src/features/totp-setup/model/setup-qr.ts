// 인증 앱 등록 주소(otpauth://)를 실제 QR 칸으로 바꾼다(SCR-020 ④·⑦). qrcode는 이 단계에서만 늦게 가져와 첫 화면 JS에 싣지 않는다.
// 주소에 비밀 키가 들어 있어 바깥 QR 서비스나 이미지 주소로 만들지 않는다.
import type { QrMatrix } from '@peaket/ds/RotatingQR';

interface QrLibrary {
  create(text: string, options: { errorCorrectionLevel: 'M' }): { modules: { size: number; data: ArrayLike<number> } };
}

/** 그리지 못하면 null이다. 화면은 같은 내용의 설정 키를 함께 보이므로 등록을 이어 갈 수 있다 */
export async function setupQrOf(otpauthUri: string, load: () => Promise<{ default: QrLibrary }> = () => import('qrcode')): Promise<QrMatrix | null> {
  try {
    const { modules } = (await load()).default.create(otpauthUri, { errorCorrectionLevel: 'M' });
    return { size: modules.size, cells: Array.from(modules.data, (v) => v === 1) };
  } catch {
    return null;
  }
}
