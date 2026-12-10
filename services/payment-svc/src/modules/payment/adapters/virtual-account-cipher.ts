// 가상계좌 번호 필드 암호화(docs/security/secrets-and-keys.md '가상계좌 번호 필드 암호화 키', ADR-0073·ADR-0428, docs/features/payment.md §6 '필드 암호화', BUILD_ORDER HOT-151·HOT-146).
// 저장 꼴은 identity-svc TOTP 시드 봉투와 같다: 판 1바이트(1) ‖ 감싼 데이터 키 길이 2바이트(빅 엔디언) ‖ 감싼 데이터 키 ‖ IV 12바이트 ‖ 태그 16바이트 ‖ 암호문을 base64로 text 칸에 둔다.
// 데이터 키로 AES-256-GCM 암호화하고 추가 인증 데이터는 암호화 컨텍스트 {paymentId, purpose}를 키 순서로 정렬한 JSON이다(다른 결제 행으로 옮기면 태그가 맞지 않는다).
// 데이터 키를 감싸는 것은 둘이다. 운영·스테이징은 KMS(GenerateDataKey·Decrypt에 같은 컨텍스트, 감싼 데이터 키 자리에 KMS 암호문, ADR-0428 결정 3)이고,
// local·ci·demo는 환경 키 값으로 감쌀 수도 있다. 설정은 KMS 키가 먼저이고 둘 다 없으면 NoKeyVirtualAccountCipher다(저장하지 않고 드러낸다).
// 키·데이터 키는 비공개 칸에만 두거나 쓴 뒤 0으로 지운다. 객체를 로그로 찍거나 JSON으로 바꿔도 실리지 않는다([ASVS v5.0.0-16.2.5]). 오류 글에 값을 싣지 않는다.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { VirtualAccountCipher } from '../domain/virtual-account.js';
import { type DataKeyClient, isKmsAlias, kmsEndpointFromEnv } from './kms-clients.js';

const KEY_ENV = 'PEAKET_PAYMENT_VA_FIELD_KEY';
const KMS_ENV = 'PEAKET_PAYMENT_VA_FIELD_KMS_KEY';
/** 키 값 설정을 받는 환경(결제 수단 라벨 키 pay와 같다). 운영·스테이징은 KMS 키만 */
const KEY_VALUE_ENVS: ReadonlySet<string> = new Set(['local', 'ci', 'demo']);
const KEY_BYTES = 32;
const VERSION = 1;
/** payment.md §6 '필드 암호화'의 암호화 컨텍스트 용도 */
const PURPOSE = 'peaket-payment-va-v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** 판 1바이트 + 감싼 데이터 키 길이 2바이트 */
const HEAD_BYTES = 3;
/** 감싼 데이터 키 길이 칸(2바이트)에 드는 최대 길이 */
const MAX_WRAPPED_BYTES = 0xffff;
/** 환경 키로 감싼 데이터 키(IV ‖ 암호문 ‖ 태그)의 길이 */
const LOCAL_WRAPPED_BYTES = IV_BYTES + KEY_BYTES + TAG_BYTES;

class CipherFailure extends Error {
  constructor() {
    super('가상계좌 번호를 암호화하거나 열지 못했다');
    this.name = 'VirtualAccountCipherFailure';
  }
}

/** 암호화 컨텍스트(KMS가 Decrypt 때 대조한다) */
function contextOf(paymentId: string): Record<string, string> {
  return { paymentId, purpose: PURPOSE };
}

/** 컨텍스트를 키 순서로 정렬한 JSON(추가 인증 데이터) */
function aadOf(context: Readonly<Record<string, string>>): Buffer {
  const sorted = Object.fromEntries(Object.entries(context).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return Buffer.from(JSON.stringify(sorted), 'utf8');
}

function encrypt(key: Uint8Array, aad: Buffer, plain: Uint8Array): { iv: Buffer; tag: Buffer; ct: Buffer } {
  const iv = randomBytes(IV_BYTES);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), ct };
}

function decrypt(key: Uint8Array, aad: Buffer, iv: Buffer, tag: Buffer, ct: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(aad);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

/** 저장 꼴로 묶는다 */
function packSealed(wrapped: Uint8Array, body: { iv: Buffer; tag: Buffer; ct: Buffer }): string {
  const head = Buffer.alloc(HEAD_BYTES);
  head.writeUInt8(VERSION, 0);
  head.writeUInt16BE(wrapped.length, 1);
  return Buffer.concat([head, wrapped, body.iv, body.tag, body.ct]).toString('base64');
}

/**
 * 저장 꼴을 나눈다. 감싼 데이터 키는 1바이트 이상, 암호문은 1바이트 이상이다
 * @throws CipherFailure 판이 다름, 길이가 맞지 않음
 */
function unpackSealed(sealed: string): { wrapped: Buffer; iv: Buffer; tag: Buffer; ct: Buffer } {
  const b = Buffer.from(sealed, 'base64');
  if (b.length < HEAD_BYTES || b.readUInt8(0) !== VERSION) throw new CipherFailure();
  const n = b.readUInt16BE(1);
  if (n < 1 || b.length < HEAD_BYTES + n + IV_BYTES + TAG_BYTES + 1) throw new CipherFailure();
  const at = HEAD_BYTES + n;
  return { wrapped: b.subarray(HEAD_BYTES, at), iv: b.subarray(at, at + IV_BYTES), tag: b.subarray(at + IV_BYTES, at + IV_BYTES + TAG_BYTES), ct: b.subarray(at + IV_BYTES + TAG_BYTES) };
}

/** 키를 쓰지 못하는 환경(운영·스테이징에 키 설정이 없음 등)의 암호기. 부르는 쪽은 ready를 먼저 본다 */
export class NoKeyVirtualAccountCipher implements VirtualAccountCipher {
  readonly ready = false;

  async seal(): Promise<string> {
    throw new CipherFailure();
  }

  async open(): Promise<string> {
    throw new CipherFailure();
  }

  toJSON(): string {
    return '[NoKeyVirtualAccountCipher]';
  }
}

/** local·ci·demo의 봉투 암호화(환경 키로 데이터 키를 AES-256-GCM으로 감싼다) */
export class LocalVirtualAccountCipher implements VirtualAccountCipher {
  readonly ready = true;
  readonly #key: Buffer;

  /** @throws Error 키가 32바이트가 아님 */
  constructor(key: Uint8Array) {
    if (key.length !== KEY_BYTES) throw new Error(`가상계좌 필드 암호화 키는 ${KEY_BYTES}바이트다`);
    this.#key = Buffer.from(key);
  }

  async seal(paymentId: string, accountNumber: string): Promise<string> {
    const aad = aadOf(contextOf(paymentId));
    const dataKey = randomBytes(KEY_BYTES);
    try {
      const wrapped = encrypt(this.#key, aad, dataKey);
      return packSealed(Buffer.concat([wrapped.iv, wrapped.ct, wrapped.tag]), encrypt(dataKey, aad, Buffer.from(accountNumber, 'utf8')));
    } finally {
      dataKey.fill(0);
    }
  }

  async open(paymentId: string, sealed: string): Promise<string> {
    try {
      const p = unpackSealed(sealed);
      if (p.wrapped.length !== LOCAL_WRAPPED_BYTES) throw new CipherFailure();
      const aad = aadOf(contextOf(paymentId));
      const w = p.wrapped;
      const dataKey = decrypt(this.#key, aad, w.subarray(0, IV_BYTES), w.subarray(IV_BYTES + KEY_BYTES), w.subarray(IV_BYTES, IV_BYTES + KEY_BYTES));
      try {
        return decrypt(dataKey, aad, p.iv, p.tag, p.ct).toString('utf8');
      } finally {
        dataKey.fill(0);
      }
    } catch {
      throw new CipherFailure();
    }
  }

  toJSON(): string {
    return '[LocalVirtualAccountCipher]';
  }
}

/**
 * 운영·스테이징의 봉투 암호화(ADR-0428 결정 3): 봉할 때마다 KMS GenerateDataKey(AES_256)로 새 데이터 키를 받고, 열 때 KMS Decrypt로 데이터 키를 푼다.
 * 두 호출 모두 컨텍스트 {paymentId, purpose}를 넘겨 KMS도 결제 건을 대조한다(GCM 추가 인증 데이터와 두 겹). 데이터 키 평문은 쓴 뒤 0으로 지운다.
 * KMS 실패·시간 초과(연결 1초·요청 2초 [가정], 두 번까지, kms-clients.ts)는 봉하기·열기 실패다. 결제는 막지 않고 부르는 쪽이 지표·SEV2 로그로 드러낸다.
 */
export class KmsVirtualAccountCipher implements VirtualAccountCipher {
  readonly ready = true;
  readonly #client: DataKeyClient;
  readonly #keyId: string;

  /** @throws Error KMS 별칭(키 정책은 키에 붙으므로 키 ID나 키 ARN만) */
  constructor(client: DataKeyClient, keyId: string) {
    if (isKmsAlias(keyId)) throw new Error('KMS 별칭은 받지 않는다(키 ID나 키 ARN)');
    this.#client = client;
    this.#keyId = keyId;
  }

  async seal(paymentId: string, accountNumber: string): Promise<string> {
    const context = contextOf(paymentId);
    let dataKey: Uint8Array | undefined;
    try {
      const generated = await this.#client.generateDataKey(this.#keyId, context);
      dataKey = generated.plaintext;
      if (dataKey.length !== KEY_BYTES || generated.wrapped.length < 1 || generated.wrapped.length > MAX_WRAPPED_BYTES) throw new CipherFailure();
      return packSealed(generated.wrapped, encrypt(dataKey, aadOf(context), Buffer.from(accountNumber, 'utf8')));
    } catch {
      throw new CipherFailure();
    } finally {
      dataKey?.fill(0);
    }
  }

  async open(paymentId: string, sealed: string): Promise<string> {
    const context = contextOf(paymentId);
    let dataKey: Uint8Array | undefined;
    try {
      const p = unpackSealed(sealed);
      dataKey = await this.#client.decrypt(this.#keyId, p.wrapped, context);
      if (dataKey.length !== KEY_BYTES) throw new CipherFailure();
      return decrypt(dataKey, aadOf(context), p.iv, p.tag, p.ct).toString('utf8');
    } catch {
      throw new CipherFailure();
    } finally {
      dataKey?.fill(0);
    }
  }

  toJSON(): string {
    return '[KmsVirtualAccountCipher]';
  }
}

/**
 * 설정에서 만든다. 경고는 부른 쪽이 로그로 남긴다. KMS 키 설정이 값 설정보다 먼저다(값 설정은 읽지 않는다, payment.md §6 '필드 암호화').
 * @param o.dataKeyClient KMS 키 설정일 때 데이터 키 클라이언트를 만든다(흉내 서버 주소를 받는다). 시작 파일이 kmsDataKeyClient를, 시험이 대역을 넣는다
 * @throws Error 키 값이 local·ci·demo 밖에 있음, PEAKET_KMS_ENDPOINT가 local·ci 밖에 있음, KMS 별칭, KMS 키인데 dataKeyClient 없음, 32바이트가 아님(시작 실패). 글에 키 값을 싣지 않는다
 */
export function virtualAccountCipherFromEnv(env: Record<string, string | undefined>, o: { dataKeyClient?: (endpoint: string | undefined) => DataKeyClient } = {}): { cipher: VirtualAccountCipher; warnings: string[] } {
  const endpoint = kmsEndpointFromEnv(env);
  const kmsKeyId = env[KMS_ENV];
  if (kmsKeyId) {
    if (isKmsAlias(kmsKeyId)) throw new Error(`${KMS_ENV}는 KMS 키 ID나 키 ARN이다(별칭은 받지 않는다)`);
    if (!o.dataKeyClient) throw new Error(`${KMS_ENV}가 있으면 KMS 데이터 키 클라이언트가 있어야 한다`);
    return { cipher: new KmsVirtualAccountCipher(o.dataKeyClient(endpoint), kmsKeyId), warnings: [] };
  }
  const raw = env[KEY_ENV];
  if (raw) {
    const peaketEnv = env.PEAKET_ENV ?? 'prod';
    if (!KEY_VALUE_ENVS.has(peaketEnv)) throw new Error(`${KEY_ENV}(필드 암호화 키 값)는 ${[...KEY_VALUE_ENVS].join('·')}에서만 쓴다. 운영은 ${KMS_ENV}`);
    const key = Buffer.from(raw, 'base64');
    if (key.length !== KEY_BYTES) throw new Error(`${KEY_ENV}는 base64 ${KEY_BYTES}바이트여야 한다`);
    return { cipher: new LocalVirtualAccountCipher(key), warnings: [] };
  }
  return { cipher: new NoKeyVirtualAccountCipher(), warnings: [`${KMS_ENV}·${KEY_ENV}가 없어 가상계좌 번호를 저장하지 않는다(payment §6)`] };
}
