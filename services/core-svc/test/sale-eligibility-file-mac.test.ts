// 판매 자격 명단 파일의 확인 값(HOT-250, ADR-0471 결정 1·3·4, docs/security/secrets-and-keys.md '판매 자격 명단 파일 확인 키').
// 기대값은 제품 코드가 아니라 openssl로 따로 계산했다. 예(키 32바이트가 모두 0x09):
//   printf 'PEAKET-sale-eligibility-file-v1\0PK7-42Q9\n' | openssl dgst -sha256 -mac HMAC -macopt hexkey:<09 서른두 번>
import { inspect } from 'node:util';
import { describe, expect, test } from 'vitest';
import { loadSaleEligibilityFileMac } from '../src/modules/catalog/index.js';

const KEY_ENV = 'PEAKET_SALE_ELIGIBILITY_FILE_KEY';
const FILE = new TextEncoder().encode('PK7-42Q9\n');
const FILE_SHA256 = 'dcf60dbebe5ea7331b1741048481cf0cf6a030182bbf3b7d1b1e584624a26927';
/** 32바이트가 모두 0x09 */
const NINES = 'CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=';
const NINES_HMAC = 'c4b619961468fbf266f79a9e03681ebca1032cd9d7b8ef8c023891ba3eab2e5a';
/** FB FF가 열여섯 번. base64와 base64url의 글자가 서로 다르다 */
const MIXED = '+//7//v/+//7//v/+//7//v/+//7//v/+//7//v/+/8=';
const MIXED_URL = '-__7__v_-__7__v_-__7__v_-__7__v_-__7__v_-_8';
const MIXED_HMAC = 'f98b663a947df50c82278713ab10d9d5ee5afa501b9736f003d6c9dc670451a2';
/** 키가 없는 local·ci의 고정 시험 키 SHA-256("peaket-local-ci-sale-eligibility-file-key-v1")로 만든 값 */
const LOCAL_CI_HMAC = '95f80f9e093ff1f1a81832e770451834064032280a66aa46c83cbf99153f34b9';

const load = (env: string | undefined, key?: string) => loadSaleEligibilityFileMac({ ...(env === undefined ? {} : { PEAKET_ENV: env }), ...(key === undefined ? {} : { [KEY_ENV]: key }) });
const hex = (env: string | undefined, key?: string, file: Uint8Array = FILE) => Buffer.from(load(env, key).mac(file)).toString('hex');
/** 던진 오류를 돌려준다. 던지지 않으면 시험이 실패한다 */
function thrown(f: () => unknown): Error {
  let out: unknown;
  try {
    out = f();
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return e as Error;
  }
  throw new Error(`던지지 않고 ${inspect(out)}를 돌려줬다`);
}

describe('HOT-250 명단 파일 확인 값', () => {
  test('HOT-250 명단 파일 확인 값 ① 용도 글과 0x00을 앞에 붙인 HMAC-SHA256이다 [ASVS v5.0.0-14.2.4]', () => {
    for (const env of ['local', 'ci', 'demo', 'staging', 'prod']) expect(hex(env, NINES), env).toBe(NINES_HMAC);
    expect(hex('prod', NINES)).not.toBe(FILE_SHA256);
    // 키를 바꾸면 값이 바뀌고, base64url로 적은 같은 키는 같은 값이다
    expect([hex('prod', MIXED), hex('prod', MIXED_URL)]).toEqual([MIXED_HMAC, MIXED_HMAC]);
    // 큰 버퍼의 한 토막을 받아도 그 토막만 센다. 같은 객체를 다시 불러도 값이 같다
    const padded = new Uint8Array([0x41, ...FILE, 0x42]);
    const mac = load('prod', NINES);
    expect([mac.mac(padded.subarray(1, 1 + FILE.length)), mac.mac(FILE)].map((b) => Buffer.from(b).toString('hex'))).toEqual([NINES_HMAC, NINES_HMAC]);
  });

  test('HOT-250 명단 파일 확인 값 ② 키가 없으면 local·ci만 뜨고 나머지는 시작하지 않는다 [ASVS v5.0.0-16.5.3]', () => {
    for (const env of ['demo', 'staging', 'prod', undefined, '', 'production']) {
      for (const key of [undefined, '']) expect(thrown(() => load(env, key)).message, `PEAKET_ENV=${env}, 키=${key}`).toContain(KEY_ENV);
    }
    // local·ci는 저장소에 적힌 고정 시험 키를 쓴다. 다시 읽어도 값이 이어지고 키 없는 SHA-256으로 돌아가지 않는다
    for (const env of ['local', 'ci']) {
      for (const key of [undefined, '']) expect([hex(env, key), hex(env, key)], `${env}, 키=${key}`).toEqual([LOCAL_CI_HMAC, LOCAL_CI_HMAC]);
    }
    expect(LOCAL_CI_HMAC).not.toBe(FILE_SHA256);
  });

  test('HOT-250 명단 파일 확인 값 ③ 틀린 키는 어느 환경에서도 거절하고 키를 드러내지 않는다 [ASVS v5.0.0-16.2.5]', () => {
    const wrong = {
      '31바이트': Buffer.alloc(31, 7).toString('base64'),
      '33바이트': Buffer.alloc(33, 7).toString('base64'),
      // Node의 base64 해석은 모르는 글자를 건너뛴다. 그대로 두면 아래 둘은 32바이트로 읽힌다
      '느낌표가 섞임': `${NINES.slice(0, 20)}!${NINES.slice(20)}`,
      '한글이 섞임': `${NINES.slice(0, 20)}키${NINES.slice(20)}`,
      // 32바이트를 16진으로 적은 흔한 실수(base64로는 48바이트다)
      '16진 64자': '07'.repeat(32),
    };
    for (const [what, key] of Object.entries(wrong)) {
      for (const env of ['local', 'prod']) {
        const e = thrown(() => load(env, key));
        expect(e.message, `${what}, ${env}`).toContain(KEY_ENV);
        expect(inspect(e, { showHidden: true, depth: 10 }), `${what}, ${env}: 오류에 받은 값이 있다`).not.toContain(key);
      }
    }
    // 맞는 키로 만든 객체를 글로 바꿔도 키가 없다(base64·16진·바이트 목록)
    const mac = load('prod', MIXED);
    const shown = [JSON.stringify(mac), String(mac), inspect(mac, { showHidden: true, depth: 10 })].join('\n').toLowerCase();
    const bare = shown.replace(/\s+/g, '');
    for (const needle of [MIXED.toLowerCase(), MIXED_URL.toLowerCase(), 'fbfffbff', '251,255,251,255']) expect(bare).not.toContain(needle);
  });
});
