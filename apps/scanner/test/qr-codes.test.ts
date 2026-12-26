// O-T54 SW-19 부스 코드·기기 등록 코드 QR 읽기(계획 FIX-scanner-web-2026-12-23 §2 api/qr-codes.ts).
// 정본: docs/features/offline-gate.md §9.1(부스 코드: 혼동 글자 I·O·0·1을 뺀 32글자 가운데 8자)·§6.1(등록 QR `/enroll#code=XXXX-XXXX-XXXX`, 대소문자·하이픈·공백 무시).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base45 } from './scanner-fixture.ts';

interface QrCodes {
  boothCodeFromQr(raw: string): string | undefined;
  enrollmentCodeFromQr(raw: string): string | undefined;
}
const MODULE = '../src/shared/api/qr-codes.ts';
async function mod(): Promise<QrCodes> {
  const m = (await import(MODULE).catch(() => ({}))) as Partial<QrCodes>;
  for (const name of ['boothCodeFromQr', 'enrollmentCodeFromQr'] as const) assert.equal(typeof m[name], 'function', `${MODULE}의 ${name}가 없다`);
  return m as QrCodes;
}
const bare = (v: string | undefined) => v?.replace(/[-\s]/g, '').toUpperCase();
/** 관람객 입장 QR(93바이트 base45). 부스·등록 코드로 읽으면 안 된다 */
const TICKET_QR = base45(new Uint8Array(93).fill(1));

test('O-T54 SW-19 ① 부스 QR은 8자 코드만 받고, 7·9자, 혼동 글자(I·O·0·1), 입장 QR, 주소, 빈 글자는 받지 않는다', async () => {
  const { boothCodeFromQr } = await mod();
  assert.equal(boothCodeFromQr('K7QD2M9X'), 'K7QD2M9X');
  for (const bad of ['', 'K7QD2M9', 'K7QD2M9XA', 'K7QD2M9I', 'K7QD2M9O', 'K7QD2M90', 'K7QD2M91', TICKET_QR, 'https://evil.example/K7QD2M9X']) {
    assert.equal(boothCodeFromQr(bad), undefined, JSON.stringify(bad));
  }
});

test('O-T54 SW-19 ② 등록 QR은 콘솔이 만든 등록 주소나 코드 글자에서 코드를 읽는다', async () => {
  const { enrollmentCodeFromQr } = await mod();
  assert.equal(bare(enrollmentCodeFromQr('https://scanner.peaket.example/enroll#code=KDTW-BMQX-HLRP')), 'KDTWBMQXHLRP');
  assert.equal(bare(enrollmentCodeFromQr('KDTW-BMQX-HLRP')), 'KDTWBMQXHLRP');
});

test('O-T54 SW-19 ③ 코드가 없거나 비거나 깨졌거나 모양이 틀린 글자(입장 QR·부스 코드·다른 주소)는 등록 코드가 아니다', async () => {
  const { enrollmentCodeFromQr } = await mod();
  for (const bad of ['', 'https://scanner.peaket.example/enroll', 'https://scanner.peaket.example/enroll#code=', 'https://scanner.peaket.example/enroll#code=%E0%A4%A', 'https://scanner.peaket.example/login#other=1', 'KDTW-BMQX', TICKET_QR]) {
    assert.equal(enrollmentCodeFromQr(bad), undefined, JSON.stringify(bad));
  }
});
