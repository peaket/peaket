// 종이 표 QR v2의 바이트와 글자(docs/features/box-office.md §7.2, ADR-0648). 서명은 부르는 쪽이 한다.
// 종이는 15초마다 다시 서명할 수 없어, 서버가 발권 때 서명한 값을 그대로 인쇄한다. 스캐너는 공개키만으로 확인한다.
// 형식 버전 2(1) ‖ 표 ID(16) ‖ 회차 ID(16) ‖ keyId(8) ‖ 구역 표시(4) ‖ 발권 시각(4, 빅엔디언 초) ‖ 서명(64, P-256 IEEE P1363) = 113바이트, base45 170자
import { createHash } from 'node:crypto';

const VERSION = 2;
const SIGNING_LABEL = Buffer.from('PEAKET-QR-v2', 'ascii');
const KEY_ID_BYTES = 8;
const SIGNATURE_BYTES = 64;
const GATE_ZONE_TAG_BYTES = 4;
const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export interface PaperQrFields {
  readonly ticketId: string;
  readonly eventId: string;
  readonly gateZone: string;
  readonly issuedAtMs: number;
  /** 서명 키의 공개키 SPKI SHA-256 앞 8바이트(QR v1과 같은 규칙) */
  readonly keyId: Uint8Array;
}

/** sign은 QR v2 서명 대상('PEAKET-QR-v2' ‖ 서명 앞의 모든 바이트)을 받아 64바이트 서명을 준다 */
export function paperQrText(fields: PaperQrFields, sign: (message: Uint8Array) => Uint8Array): string {
  if (fields.keyId.length !== KEY_ID_BYTES) throw new Error('QR v2의 keyId는 8바이트여야 한다');
  const issuedAt = Buffer.alloc(4);
  issuedAt.writeUInt32BE(Math.floor(fields.issuedAtMs / 1000));
  const unsigned = Buffer.concat([Buffer.of(VERSION), uuidBytes(fields.ticketId), uuidBytes(fields.eventId), fields.keyId, gateZoneTag(fields.gateZone), issuedAt]);
  const signature = sign(Buffer.concat([SIGNING_LABEL, unsigned]));
  if (signature.length !== SIGNATURE_BYTES) throw new Error('QR v2의 서명은 64바이트여야 한다');
  return base45(Buffer.concat([unsigned, signature]));
}

/** 목록에 없는 표의 게이트를 견주는 표시. 구역 이름은 길이가 저마다라 해시 앞 4바이트만 싣는다 */
function gateZoneTag(gateZone: string): Buffer {
  return createHash('sha256').update(gateZone, 'utf8').digest().subarray(0, GATE_ZONE_TAG_BYTES);
}

function uuidBytes(uuid: string): Buffer {
  const bytes = Buffer.from(uuid.replaceAll('-', ''), 'hex');
  if (bytes.length !== 16) throw new Error('QR v2의 ID는 UUID여야 한다');
  return bytes;
}

/** RFC 9285: 두 바이트를 세 글자로, 남은 한 바이트를 두 글자로 적는다 */
function base45(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i]! * 256 + bytes[i + 1]!;
    text += BASE45[n % 45]! + BASE45[Math.floor(n / 45) % 45]! + BASE45[Math.floor(n / 2025)]!;
  }
  if (bytes.length % 2 === 0) return text;
  const last = bytes[bytes.length - 1]!;
  return text + BASE45[last % 45]! + BASE45[Math.floor(last / 45)]!;
}
