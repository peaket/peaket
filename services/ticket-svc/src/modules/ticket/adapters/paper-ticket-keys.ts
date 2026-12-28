// 매표소 종이 표 QR v2의 서명 키(docs/security/secrets-and-keys.md '종이 표 QR 서명 키', docs/features/box-office.md §7.2, ADR-0648).
// 개인키는 시작 때 메모리로만 읽고 이 파일 밖으로 내보내지 않는다. 오류 글에도 키 값을 싣지 않는다.
import { createPrivateKey, createPublicKey, type KeyObject, sign, verify } from 'node:crypto';
import { deviceKeyMaterialOf, keyIdTextOf, publicKeyTextOf, type PublicKeyJwk } from '../domain/device-key.js';
import { paperQrText } from '../domain/paper-qr.js';
import type { PaperTicketSigner } from '../domain/ports.js';
import type { PaperTicketRecord } from '../domain/ticket.js';

/** 서명 개인 JWK(P-256). 없으면 매표소 표를 발권하지 않는다 */
export const PAPER_TICKET_SIGNING_KEY_ENV = 'PEAKET_PAPER_TICKET_SIGNING_KEY';
/** 서명 키를 바꾸는 동안 스캐너가 함께 받는 공개 JWK 배열. 옛 키(이미 뽑은 표)와 다음 키(미리 나눠 주기)를 둔다 */
export const PAPER_TICKET_VERIFY_KEYS_ENV = 'PEAKET_PAPER_TICKET_VERIFY_KEYS';

const COORDINATE = /^[A-Za-z0-9_-]{43}$/;

type Env = Readonly<Record<string, string | undefined>>;

export interface PaperTicketPublicKey {
  readonly keyId: string;
  /** 압축 공개키 base64url(회차 목록의 keys[].publicKey와 같은 꼴) */
  readonly publicKey: string;
}

class EcdsaPaperTicketSigner implements PaperTicketSigner {
  readonly #privateKey: KeyObject;
  readonly #keyId: Uint8Array;

  constructor(privateKey: KeyObject, keyId: Uint8Array) {
    this.#privateKey = privateKey;
    this.#keyId = keyId;
  }

  sign(ticket: PaperTicketRecord): string {
    return paperQrText({ ticketId: ticket.ticketId, eventId: ticket.eventId, gateZone: ticket.gateZone, issuedAtMs: ticket.issuedAtMs, keyId: this.#keyId }, (message) =>
      sign('sha256', message, { key: this.#privateKey, dsaEncoding: 'ieee-p1363' }),
    );
  }
}

export class PaperTicketKeys {
  private constructor(
    /** 서명 키를 설정하지 않았으면 없다 */
    readonly signer: PaperTicketSigner | undefined,
    /** 스캐너 목록에 싣는 공개키. 지금 서명 키가 먼저다 */
    readonly publicKeys: readonly PaperTicketPublicKey[],
  ) {}

  /** @throws 값이 있는데 P-256 JWK가 아니거나, 개인키의 짝이 아니거나, 공개키 자리에 개인키가 있다 */
  static fromEnv(env: Env): PaperTicketKeys {
    const signing = signingKeyOf(env[PAPER_TICKET_SIGNING_KEY_ENV]);
    const verifyKeys = verifyKeysOf(env[PAPER_TICKET_VERIFY_KEYS_ENV]);
    const publicKeys = new Map([...(signing ? [signing.jwk] : []), ...verifyKeys].map((jwk) => publicKeyOf(jwk)).map((key) => [key.keyId, key]));
    return new PaperTicketKeys(signing?.signer, [...publicKeys.values()]);
  }
}

function signingKeyOf(raw: string | undefined): { readonly signer: PaperTicketSigner; readonly jwk: PublicKeyJwk } | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = parseJson(PAPER_TICKET_SIGNING_KEY_ENV, raw);
  const jwk = p256PublicJwk(PAPER_TICKET_SIGNING_KEY_ENV, value);
  const { d } = value as { d?: unknown };
  if (typeof d !== 'string' || !COORDINATE.test(d)) throw new Error(`${PAPER_TICKET_SIGNING_KEY_ENV}는 개인 JWK여야 한다`);
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: { ...jwk, d }, format: 'jwk' });
  } catch {
    throw new Error(`${PAPER_TICKET_SIGNING_KEY_ENV}를 P-256 개인키로 읽지 못했다`);
  }
  // 공개 좌표가 짝이 아니면 스캐너가 모든 표를 위조로 본다. 시작할 때 한 번 서명해 본다
  const probe = Buffer.from('PEAKET-paper-key-check');
  const signature = sign('sha256', probe, { key: privateKey, dsaEncoding: 'ieee-p1363' });
  if (!verify('sha256', probe, { key: createPublicKey({ key: { ...jwk }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, signature)) {
    throw new Error(`${PAPER_TICKET_SIGNING_KEY_ENV}의 공개 좌표가 개인키의 짝이 아니다`);
  }
  return { signer: new EcdsaPaperTicketSigner(privateKey, deviceKeyMaterialOf(jwk).keyId), jwk };
}

function verifyKeysOf(raw: string | undefined): readonly PublicKeyJwk[] {
  if (raw === undefined || raw.trim() === '') return [];
  const values = parseJson(PAPER_TICKET_VERIFY_KEYS_ENV, raw);
  if (!Array.isArray(values)) throw new Error(`${PAPER_TICKET_VERIFY_KEYS_ENV}는 공개 JWK 배열이어야 한다`);
  return values.map((value: unknown) => {
    const jwk = p256PublicJwk(PAPER_TICKET_VERIFY_KEYS_ENV, value);
    if ('d' in (value as object)) throw new Error(`${PAPER_TICKET_VERIFY_KEYS_ENV}에는 공개 JWK만 넣는다`);
    return jwk;
  });
}

function parseJson(name: string, raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${name}는 JSON이어야 한다`);
  }
}

function p256PublicJwk(name: string, value: unknown): PublicKeyJwk {
  const jwk = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const { kty, crv, x, y } = jwk;
  if (kty !== 'EC' || crv !== 'P-256' || typeof x !== 'string' || !COORDINATE.test(x) || typeof y !== 'string' || !COORDINATE.test(y)) throw new Error(`${name}는 P-256 JWK여야 한다`);
  try {
    createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' });
  } catch {
    throw new Error(`${name}의 공개 좌표가 곡선 위의 점이 아니다`);
  }
  return { kty, crv, x, y };
}

function publicKeyOf(jwk: PublicKeyJwk): PaperTicketPublicKey {
  const { keyId, publicKey } = deviceKeyMaterialOf(jwk);
  return { keyId: keyIdTextOf(keyId), publicKey: publicKeyTextOf(publicKey) };
}
