// BAT-455 시험 공용: 메모리 카탈로그 시드, 푸시 키·VAPID 키 만들기(N-T17~N-T24).
import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, type ECDH } from 'node:crypto';
import type { MemoryCatalogRepository, Production } from '../src/modules/catalog/index.js';

export const b64url = (b: Buffer): string => b.toString('base64url');

export function seedEvent(
  repo: MemoryCatalogRepository,
  o: { openAt?: Date; startsAt?: Date; saleReview?: Production['saleReview']; promoterId?: string } = {},
): { productionId: string; eventId: string } {
  const promoterId = o.promoterId ?? randomUUID();
  const productionId = randomUUID();
  const p: Production = {
    id: productionId,
    promoterId,
    placeId: randomUUID(),
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: o.saleReview ?? 'APPROVED',
    saleApprovedAt: new Date('2026-11-01T00:00:00Z'),
  };
  repo.productions.set(productionId, p);
  const eventId = randomUUID();
  repo.events.set(eventId, {
    id: eventId,
    productionId,
    venueId: randomUUID(),
    openAt: o.openAt ?? new Date('2026-12-01T03:00:00Z'),
    startsAt: o.startsAt ?? new Date('2026-12-24T10:00:00Z'),
    status: 'SCHEDULED',
  });
  return { productionId, eventId };
}

/** 브라우저 PushSubscription과 같은 P-256 키 쌍. p256dh는 65바이트 비압축 점이다 */
export function pushKeyPair(): { p256dh: string; auth: string; privateKey: ReturnType<typeof createECDH> } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)), privateKey: ecdh };
}

export function vapidKeys(): { privateKey: string; publicKey: string; subject: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const raw = publicKey.export({ format: 'jwk' });
  if (typeof raw.x !== 'string' || typeof raw.y !== 'string') throw new Error('P-256 공개키를 꺼내지 못했다');
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(raw.x, 'base64url'), Buffer.from(raw.y, 'base64url')]);
  return { privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey: b64url(point), subject: 'mailto:notify@peaket.test' };
}

/**
 * 웹 푸시 aes128gcm 본문 풀기: RFC 8291 §3.3·§3.4와 RFC 8188 §2.2의 유도를 제품 코드(domain/push-crypto.ts)와 따로 쓴 시험 쪽 기준이다.
 * IKM = HKDF(salt = auth, IKM = ECDH(ua_private, as_public), info = "WebPush: info\0" ‖ ua_public ‖ as_public, 32)
 * CEK = HKDF(salt, IKM, "Content-Encoding: aes128gcm\0", 16), NONCE = HKDF(salt, IKM, "Content-Encoding: nonce\0", 12)
 * (PRK = HKDF-Extract(salt, IKM) 한 번. 브라우저가 푸는 길과 같다). 레코드 하나만 다루고, 마지막 레코드 구분자 0x02 뒤 채움(0)을 지운다.
 * 이 함수 자체는 RFC 8291 부록 A 예시로 N-T21 ⑦이 확인한다. 인증 태그가 맞지 않으면 던진다(Node 'unable to authenticate data').
 */
export function rfc8291Decrypt(body: Buffer, ua: { privateKey: ECDH; p256dh: string; auth: string }): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const record = body.subarray(21 + idlen);
  if (idlen !== 65 || record.length > rs) throw new Error(`aes128gcm 머리가 웹 푸시 한 레코드 꼴이 아니다(idlen ${idlen}, rs ${rs}, 레코드 ${record.length})`);
  const uaPublic = Buffer.from(ua.p256dh, 'base64url');
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'latin1'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ua.privateKey.computeSecret(asPublic), Buffer.from(ua.auth, 'base64url'), keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'latin1'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'latin1'), 12));
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(record.subarray(-16));
  const padded = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (end < 0 || padded[end] !== 2) throw new Error('aes128gcm 마지막 레코드 구분자(0x02)가 없다');
  return padded.subarray(0, end).toString('utf8');
}

/** 시험용 수신 거부 키(32바이트) */
export const OPTOUT_KEY = b64url(randomBytes(32));
