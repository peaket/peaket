// 매표소 종이 표의 QR v2 풀기(docs/features/box-office.md §7.2, ADR-0648).
// 형식 버전 2(1) ‖ 표 ID(16) ‖ 회차 ID(16) ‖ keyId(8) ‖ 구역 표시(4) ‖ 발권 시각(4, 빅엔디언 초) ‖ 서명(64) = 113바이트.
// 휴대폰 QR(v1)과 달리 서버가 발권 때 한 번 서명한다. 서명 대상은 "PEAKET-QR-v2" ‖ 서명 앞의 모든 바이트다.
import { b64uOf, concat, decodeBase45, u32be, uuidOf } from './qr-v1.ts';

export interface PaperQr {
  version: 2;
  ticketId: string;
  eventId: string;
  /** 8바이트 base64url(11자). 목록의 paperKeys에서 공개키를 찾는다 */
  keyId: string;
  /** 게이트 구역 이름의 SHA-256 앞 4바이트(base64url). gateZoneTagOf와 견준다 */
  gateZoneTag: string;
  issuedAtSec: number;
  message: Uint8Array;
  /** P-256 IEEE P1363(r ‖ s) 64바이트 */
  signature: Uint8Array;
}

export type ParsePaperQrResult = { ok: true; qr: PaperQr } | { ok: false; reason: 'INVALID_QR' | 'UNSUPPORTED_VERSION' };

const HEADER = new TextEncoder().encode('PEAKET-QR-v2');
const PAYLOAD_BYTES = 113;
const SIGNATURE_AT = 49;
const GATE_ZONE_TAG_BYTES = 4;

export function parseQrV2(raw: string): ParsePaperQrResult {
  const bytes = decodeBase45(raw);
  if (!bytes || bytes.length === 0) return { ok: false, reason: 'INVALID_QR' };
  if (bytes[0] !== 2) return { ok: false, reason: 'UNSUPPORTED_VERSION' };
  if (bytes.length !== PAYLOAD_BYTES) return { ok: false, reason: 'INVALID_QR' };
  return {
    ok: true,
    qr: {
      version: 2,
      ticketId: uuidOf(bytes.slice(1, 17)),
      eventId: uuidOf(bytes.slice(17, 33)),
      keyId: b64uOf(bytes.slice(33, 41)),
      gateZoneTag: b64uOf(bytes.slice(41, 45)),
      issuedAtSec: u32be(bytes, 45),
      message: concat(HEADER, bytes.slice(0, SIGNATURE_AT)),
      signature: bytes.slice(SIGNATURE_AT),
    },
  };
}

/** 구역 이름을 QR의 구역 표시와 같은 꼴로 바꾼다. 발권한 서버(ticket-svc paper-qr.ts)와 같은 계산이다 */
export async function gateZoneTagOf(gateZone: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gateZone));
  return b64uOf(new Uint8Array(hash).slice(0, GATE_ZONE_TAG_BYTES));
}
