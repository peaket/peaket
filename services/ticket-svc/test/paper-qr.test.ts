// 종이 표 QR v2와 서명 키(docs/features/box-office.md §7.2, docs/security/secrets-and-keys.md '종이 표 QR 서명 키', ADR-0648).
import { createHash, createPublicKey, verify } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { PAPER_TICKET_SIGNING_KEY_ENV, PAPER_TICKET_VERIFY_KEYS_ENV, PaperTicketKeys } from '../src/modules/ticket/adapters/paper-ticket-keys.js';
import { paperQrText } from '../src/modules/ticket/domain/paper-qr.js';
import type { PaperTicketRecord } from '../src/modules/ticket/domain/ticket.js';
import { newSigningJwk } from './paper-ticket-key.js';

const TICKET: PaperTicketRecord = {
  ticketId: '0190f3a1-7c2e-7a00-8b2a-6c1d5e700001',
  eventId: '0190f3a1-7c2e-7a00-8000-0000000f0541',
  orderId: '0190f3a1-7c2e-7a00-8000-0000000f0640',
  seatId: '0190f3a1-7c2e-7a00-8000-0000000f0641',
  paper: true,
  accountId: null,
  payerAccountId: null,
  gateZone: '동문',
  status: 'ISSUED',
  issueGeneration: 1,
  qrPayload: '',
  keyHash: '',
  transferPending: false,
  version: 0,
  // 초 아래는 버린다
  issuedAtMs: Date.parse('2026-11-23T10:00:00.999Z'),
};

const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
/** RFC 9285 풀기. 구현의 인코더를 쓰지 않고 시험이 직접 푼다 */
function fromBase45(text: string): Buffer {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 3) {
    const n = [...text.slice(i, i + 3)].reduce((sum, c, at) => sum + BASE45.indexOf(c) * 45 ** at, 0);
    if (text.length - i >= 3) out.push(n >> 8, n & 0xff);
    else out.push(n);
  }
  return Buffer.from(out);
}

const signingEnv = (jwk: object) => ({ [PAPER_TICKET_SIGNING_KEY_ENV]: JSON.stringify(jwk) });

describe('종이 표 QR v2', () => {
  test('BX-T7 ① [ASVS v5.0.0-11.6.1] 113바이트(170자)에 표·회차·키·구역 표시·발권 시각을 담고 ECDSA P-256으로 서명한다', () => {
    const { d: _, ...publicJwk } = newSigningJwk();
    const jwk = { ...publicJwk, d: _ };
    const text = PaperTicketKeys.fromEnv(signingEnv(jwk)).signer!.sign(TICKET);
    expect(text).toHaveLength(170);
    const bytes = fromBase45(text);
    expect(bytes).toHaveLength(113);
    const publicKey = createPublicKey({ key: publicJwk, format: 'jwk' });
    const keyId = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest().subarray(0, 8);
    expect(bytes.subarray(0, 49).toString('hex')).toBe(
      [
        '02',
        '0190f3a17c2e7a008b2a6c1d5e700001',
        '0190f3a17c2e7a0080000000000f0541',
        keyId.toString('hex'),
        createHash('sha256').update('동문').digest('hex').slice(0, 8),
        (Date.parse('2026-11-23T10:00:00.000Z') / 1000).toString(16).padStart(8, '0'),
      ].join(''),
    );
    const signs = (message: Buffer) => verify('sha256', message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, bytes.subarray(49));
    expect(signs(Buffer.concat([Buffer.from('PEAKET-QR-v2'), bytes.subarray(0, 49)]))).toBe(true);
    // 종류 표시가 다르거나 한 바이트라도 바뀌면 틀린 서명이다
    expect(signs(Buffer.concat([Buffer.from('PEAKET-QR-v1'), bytes.subarray(0, 49)]))).toBe(false);
    const moved = Buffer.from(bytes.subarray(0, 49));
    moved[41] = moved[41]! ^ 1;
    expect(signs(Buffer.concat([Buffer.from('PEAKET-QR-v2'), moved]))).toBe(false);
  });

  test('BX-T7 ② UUID가 아닌 ID와 길이가 다른 서명·키 번호로는 QR을 만들지 않는다', () => {
    const fields = { ticketId: TICKET.ticketId, eventId: TICKET.eventId, gateZone: '동문', issuedAtMs: TICKET.issuedAtMs, keyId: new Uint8Array(8) };
    expect(() => paperQrText({ ...fields, eventId: 'event-1' }, () => new Uint8Array(64))).toThrow('UUID');
    expect(() => paperQrText({ ...fields, keyId: new Uint8Array(7) }, () => new Uint8Array(64))).toThrow('8바이트');
    expect(() => paperQrText(fields, () => new Uint8Array(70))).toThrow('64바이트');
  });
});

describe('종이 표 서명 키 설정', () => {
  test('BX-T7 ③ 키가 없으면 시작하되 서명하지 못하고 스캐너에 줄 공개키도 없다', () => {
    for (const env of [{}, { [PAPER_TICKET_SIGNING_KEY_ENV]: ' ', [PAPER_TICKET_VERIFY_KEYS_ENV]: '' }]) {
      const keys = PaperTicketKeys.fromEnv(env);
      expect(keys.signer).toBeUndefined();
      expect(keys.publicKeys).toEqual([]);
    }
  });

  test('BX-T7 ④ [ASVS v5.0.0-11.1.1] 키를 바꾸는 동안 지금 키와 옛 키의 공개키를 함께 준다. 같은 키를 두 번 적어도 한 번만 준다', () => {
    const [now, { d: _, ...old }] = [newSigningJwk(), newSigningJwk()];
    const { d: __, ...nowPublic } = now;
    const keys = PaperTicketKeys.fromEnv({ ...signingEnv(now), [PAPER_TICKET_VERIFY_KEYS_ENV]: JSON.stringify([old, nowPublic]) });
    const compressed = ({ x, y }: { x: string; y: string }) =>
      Buffer.concat([Buffer.of(Buffer.from(y, 'base64url')[31]! % 2 === 1 ? 3 : 2), Buffer.from(x, 'base64url')]).toString('base64url');
    expect(keys.publicKeys.map((k) => k.publicKey)).toEqual([compressed(now), compressed(old)]);
    for (const k of keys.publicKeys) expect(k.keyId).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  test('BX-T7 ⑤ [ASVS v5.0.0-13.3.1] 틀린 키면 시작하지 않고, 오류 글에 키 값을 싣지 않는다', () => {
    const jwk = newSigningJwk();
    const other = newSigningJwk();
    const { d, ...publicJwk } = jwk;
    const wrong: Record<string, Record<string, string>> = {
      'JSON이 아님': { [PAPER_TICKET_SIGNING_KEY_ENV]: `${d}{` },
      '공개키만 있음': signingEnv(publicJwk),
      '짝이 아닌 공개 좌표': signingEnv({ ...jwk, x: other.x, y: other.y }),
      '다른 곡선': signingEnv({ ...jwk, crv: 'P-384' }),
      '확인용 자리에 개인키': { [PAPER_TICKET_VERIFY_KEYS_ENV]: JSON.stringify([jwk]) },
      '배열이 아님': { [PAPER_TICKET_VERIFY_KEYS_ENV]: JSON.stringify(publicJwk) },
    };
    for (const [why, env] of Object.entries(wrong)) {
      let message = '';
      expect(() => {
        try {
          PaperTicketKeys.fromEnv(env);
        } catch (e) {
          message = (e as Error).message;
          throw e;
        }
      }, why).toThrow(/^PEAKET_PAPER_TICKET_/);
      expect(message, why).not.toContain(d);
    }
  });
});
