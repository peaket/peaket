// BAT-455 N-T21 ③: RFC 8291 본문 암호화와 RFC 8292 VAPID JWT를 구독 개인키로 풀어 확인한다.
// F-06-1 kind 2차 창 결함 A 재현(2026-12-04) N-T21 ⑦⑧: 제품 유도가 RFC 8188 §2.2와 달라(PRK를 한 번 더 HKDF) 브라우저가 못 푸는 것을
// 제품과 따로 쓴 풀기(rfc8291Decrypt)와 RFC 8291 부록 A 예시 봉투로 잡는다. 앞서 이 파일의 풀기는 제품과 같은 잘못된 유도를 따라 써서 놓쳤다.
import { createECDH, verify } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { encryptWebPush, vapidAuthorization } from '../src/modules/notify/index.js';
import { b64url, pushKeyPair, rfc8291Decrypt, vapidKeys } from './fan-notify-support.js';

const decrypt = (body: Buffer, ua: ReturnType<typeof pushKeyPair>): string => rfc8291Decrypt(body, ua);

/** RFC 8291 부록 A(Intermediate Values for Encryption)의 공개 예시 값. 봉투 = salt ‖ rs 4096 ‖ idlen 65 ‖ as_public ‖ 암호문 */
const RFC8291_A = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

function rfcEnvelope(): Buffer {
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([Buffer.from(RFC8291_A.salt, 'base64url'), rs, Buffer.from([65]), Buffer.from(RFC8291_A.asPublic, 'base64url'), Buffer.from(RFC8291_A.ciphertext, 'base64url')]);
}

function rfcSubscriber(): { privateKey: ReturnType<typeof createECDH>; p256dh: string; auth: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(RFC8291_A.uaPrivate, 'base64url'));
  return { privateKey: ecdh, p256dh: RFC8291_A.uaPublic, auth: RFC8291_A.authSecret };
}

/**
 * 시험 이음매(계획 §12.13 kind 2차 결함 A): encryptWebPush의 넷째 선택 인자로 salt와 앱 서버 ECDH 개인키(원시 32바이트)를 정할 수 있다.
 * 기준 트리의 함수는 인자가 셋이라 넷째를 무시한다. 구현이 이음매를 넣으면 이 형 넓히기는 같은 형이 된다(type-escape 아님: 인자가 적은 함수는 많은 함수 형에 들어간다)
 */
const encryptWebPushWith = encryptWebPush as (plaintext: string, p256dh: string, auth: string, o?: { salt?: Buffer; asPrivateKey?: Buffer }) => Buffer;

describe('N-T21 ③ 웹 푸시 암호화·VAPID', () => {
  test('N-T21 ③ aes128gcm 본문을 구독 개인키로 풀면 평문이 나온다', () => {
    const ua = pushKeyPair();
    const text = JSON.stringify({ v: 1, title: '대기실이 열렸습니다', body: '20:00 전까지 들어오세요', url: '/events/1' });
    const body = encryptWebPush(text, ua.p256dh, ua.auth);
    expect(body.length).toBeGreaterThan(text.length + 21 + 16);
    expect(body.readUInt8(20)).toBe(65);
    expect(decrypt(body, ua)).toBe(text);
  });

  test('N-T21 ③ VAPID JWT는 ES256이고 aud·exp·sub가 맞다 [ASVS v5.0.0-13.2.1]', () => {
    const v = vapidKeys();
    const now = Date.parse('2026-11-05T00:00:00.000Z');
    const header = vapidAuthorization(v, 'https://fcm.googleapis.com', now);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(m).toBeTruthy();
    expect(m[2]).toBe(v.publicKey);
    const [h, p, s] = m[1]!.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toMatchObject({ alg: 'ES256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString())).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: v.subject, exp: Math.floor(now / 1000) + 12 * 60 * 60 });
    const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key: v.privateKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url'));
    expect(ok).toBe(true);
    expect(b64url(Buffer.from(s!, 'base64url'))).toBe(s);
  });
});

describe('N-T21 ⑦⑧ 웹 푸시 본문 유도는 RFC 8188·RFC 8291과 같다(F-06-1 kind 2차 창 결함 A 재현)', () => {
  test('N-T21 ⑦ 제품이 만든 aes128gcm 본문은 RFC 8291 부록 A로 확인한 RFC 유도(CEK·NONCE = HKDF(salt, IKM) 한 번)로 풀린다', () => {
    // 시험 쪽 풀기 자체가 RFC 8291 부록 A 예시 봉투를 평문 그대로 푼다(제품과 무관한 기준)
    expect(rfc8291Decrypt(rfcEnvelope(), rfcSubscriber())).toBe(RFC8291_A.plaintext);
    // 제품 봉투를 그 기준으로 푼다(브라우저가 푸는 것과 같은 유도). 유도가 다르면 인증 태그 오류로 던진다
    const ua = pushKeyPair();
    const text = JSON.stringify({ v: 1, kind: 'LOGIN_METHOD_LINKED', title: '로그인 수단을 연결했습니다', body: '카카오 로그인 수단을 연결했습니다.', url: '/my/settings' });
    expect(rfc8291Decrypt(encryptWebPush(text, ua.p256dh, ua.auth), ua)).toBe(text);
  });

  test('N-T21 ⑧ [ASVS v5.0.0-11.2.1] [ASVS v5.0.0-11.2.3] salt와 앱 서버 키를 RFC 8291 부록 A 값으로 정하면 제품 봉투가 부록 A 예시 봉투와 바이트까지 같다', () => {
    const body = encryptWebPushWith(RFC8291_A.plaintext, RFC8291_A.uaPublic, RFC8291_A.authSecret, {
      salt: Buffer.from(RFC8291_A.salt, 'base64url'),
      asPrivateKey: Buffer.from(RFC8291_A.asPrivate, 'base64url'),
    });
    expect(body.toString('base64url')).toBe(rfcEnvelope().toString('base64url'));
  });
});
