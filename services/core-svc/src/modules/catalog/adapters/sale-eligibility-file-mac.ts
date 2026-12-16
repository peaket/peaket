// 판매 자격 명단 파일의 확인 값(ADR-0471, docs/security/secrets-and-keys.md '판매 자격 명단 파일 확인 키').
// 회원 코드는 가짓수가 적어 키 없는 해시로는 작은 명단을 대입으로 되돌릴 수 있다. 그래서 비밀 키를 섞은 값만 남긴다.
import { createHash, createHmac, createSecretKey, type KeyObject } from 'node:crypto';
import { DEBUG_ERRORS_ALLOWED, PEAKET_ENVS, type PeaketEnv, PlatformConfigError } from '@peaket/platform';
import type { SaleEligibilityFileMac } from '../domain/eligibility-ports.js';

export const SALE_ELIGIBILITY_FILE_KEY_ENV = 'PEAKET_SALE_ELIGIBILITY_FILE_KEY';
const KEY_BYTES = 32;
/** 용도 글. 같은 키가 다른 일에 잘못 쓰여도 값이 겹치지 않게 한다 */
const PURPOSE = 'PEAKET-sale-eligibility-file-v1';
/** local·ci에서 키를 주지 않았을 때만 쓰는 공개된 시험 키 */
const testKey = (): Buffer => createHash('sha256').update('peaket-local-ci-sale-eligibility-file-key-v1').digest();

/** 키를 안에만 둔다. 객체를 글로 바꿔도 키가 드러나지 않는다 */
export class HmacSaleEligibilityFileMac implements SaleEligibilityFileMac {
  readonly #key: KeyObject;
  constructor(key: Buffer) {
    if (key.length !== KEY_BYTES) throw new PlatformConfigError(`판매 자격 명단 파일 확인 키는 ${KEY_BYTES}바이트여야 한다`);
    this.#key = createSecretKey(key);
  }

  /** HMAC-SHA256(키, 용도 글 ‖ 0x00 ‖ 공연 ID(소문자) ‖ 0x00 ‖ 파일 바이트) 32바이트 */
  mac(productionId: string, bytes: Uint8Array): Buffer {
    return createHmac('sha256', this.#key).update(`${PURPOSE}\0${productionId.toLowerCase()}\0`, 'utf8').update(bytes).digest();
  }
}

function decodeKey(raw: string): Buffer | undefined {
  // Node의 base64 해석은 모르는 글자를 건너뛰므로 글자를 먼저 본다. base64와 base64url을 함께 받는다
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return undefined;
  const key = Buffer.from(raw, 'base64');
  return key.length === KEY_BYTES ? key : undefined;
}

/**
 * 환경 변수의 키로 확인 값 함수를 만든다(ADR-0471 결정 4). 키가 없으면 local·ci만 고정 시험 키를 쓰고, 그 밖(환경 없음·모르는 이름 포함)은 던진다.
 * 틀린 키는 어느 환경에서도 던지며, 오류 글에 받은 값을 싣지 않는다
 */
export function loadSaleEligibilityFileMac(env: Record<string, string | undefined>): SaleEligibilityFileMac {
  const raw = env[SALE_ELIGIBILITY_FILE_KEY_ENV];
  if (raw === undefined || raw === '') {
    const peaketEnv = ((PEAKET_ENVS as readonly string[]).includes(env.PEAKET_ENV ?? '') ? env.PEAKET_ENV : 'prod') as PeaketEnv;
    if (!DEBUG_ERRORS_ALLOWED.includes(peaketEnv)) {
      throw new PlatformConfigError(`${SALE_ELIGIBILITY_FILE_KEY_ENV}가 없다. ${peaketEnv}에서는 명단 파일 확인 키 없이 시작하지 않는다(ADR-0471 결정 4)`);
    }
    return new HmacSaleEligibilityFileMac(testKey());
  }
  const key = decodeKey(raw);
  if (!key) throw new PlatformConfigError(`${SALE_ELIGIBILITY_FILE_KEY_ENV}는 base64(또는 base64url)로 적은 ${KEY_BYTES}바이트여야 한다`);
  return new HmacSaleEligibilityFileMac(key);
}
