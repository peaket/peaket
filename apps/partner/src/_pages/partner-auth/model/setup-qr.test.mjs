// SCR-020 ④ 인증 앱 등록 QR(openapi AdminInvitationTotpEnrollment.otpauthUri). 실제 qrcode 라이브러리로 만든다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupQrOf } from './setup-qr.ts';

const URI = 'otpauth://totp/PEAKET%3Aop%40stella.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=PEAKET&algorithm=SHA1&digits=6&period=30';

/** 왼쪽 위 7×7 찾기 무늬. 실제 QR이면 늘 이 모양이다 */
const FINDER = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];

test('SCR-020 ④ 등록 주소를 정사각형 QR 칸으로 바꾸고, 다른 비밀 키면 다른 무늬다', async () => {
  const qr = await setupQrOf(URI);
  assert.equal(qr.cells.length, qr.size * qr.size);
  const rows = FINDER.map((_, r) => Array.from({ length: 7 }, (_, c) => (qr.cells[r * qr.size + c] ? '1' : '0')).join(''));
  assert.deepEqual(rows, FINDER);
  assert.notDeepEqual((await setupQrOf(URI.replace('JBSW', 'KBSW'))).cells, qr.cells);
});

test('SCR-020 ④ QR 코드를 싣지 못하면 null이고 던지지 않는다(화면은 설정 키로 이어 간다)', async () => {
  assert.equal(await setupQrOf(URI, () => Promise.reject(new Error('chunk load failed'))), null);
});
