// payment-svc의 KMS 호출(ADR-0428, BUILD_ORDER HOT-146). 라벨 키 pay를 받는 GenerateMac과 가상계좌 번호 봉투의 GenerateDataKey·Decrypt를 감싼다.
// 시간 값은 docs/api/guidelines.md §8.1 '결제 KMS 키' 행(연결 1초·요청 2초 [가정], 두 번까지)이고 identity-svc·trust-svc의 KMS 호출과 같다.
// 오류는 SDK 오류를 그대로 던진다(이름이 한도 초과 THROTTLED와 그 밖의 오류를 가른다). 데이터 키 평문은 부른 쪽이 쓴 뒤 지운다.
// 설정 읽기 도우미(별칭 거절·흉내 서버 주소)도 여기 둔다: 라벨 키 링과 가상계좌 암호기가 같은 규칙을 쓴다.
import { DecryptCommand, GenerateDataKeyCommand, GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';
import { KMS_ENDPOINT_ENV, type LabelMacClient } from '@peaket/platform';

/** KMS 연결 1초·요청 2초 [가정], 두 번까지(docs/api/guidelines.md §8.1 '결제 KMS 키') */
const CONNECTION_TIMEOUT_MS = 1_000;
const REQUEST_TIMEOUT_MS = 2_000;
const MAX_ATTEMPTS = 2;
/** KMS 흉내 서버 주소를 받는 환경(payment.md §2.1 '라벨 키'·§6 '필드 암호화', identity-svc·trust-svc와 같다) */
const ENDPOINT_ENVS: ReadonlySet<string> = new Set(['local', 'ci']);

export interface KmsClientOptions {
  region: string;
  /** KMS 흉내 서버 주소(local·ci만) */
  endpoint?: string;
  /** 시험의 흉내 서버용. 없으면 SDK 기본 자격 증명 사슬(파드 신원) */
  credentials?: { accessKeyId: string; secretAccessKey: string };
}

/** 가상계좌 번호 봉투의 데이터 키(GenerateDataKey AES_256·Decrypt). 컨텍스트는 KMS가 Decrypt 때 대조한다 */
export interface DataKeyClient {
  /** @throws Error KMS 오류(SDK 오류 그대로) */
  generateDataKey(keyId: string, context: Readonly<Record<string, string>>): Promise<{ plaintext: Uint8Array; wrapped: Uint8Array }>;
  /** @throws Error KMS 오류(다른 키·다른 컨텍스트의 거절 포함, SDK 오류 그대로) */
  decrypt(keyId: string, wrapped: Uint8Array, context: Readonly<Record<string, string>>): Promise<Uint8Array>;
}

function kmsClientOf(o: KmsClientOptions): KMSClient {
  return new KMSClient({
    region: o.region,
    ...(o.endpoint ? { endpoint: o.endpoint } : {}),
    ...(o.credentials ? { credentials: o.credentials } : {}),
    maxAttempts: MAX_ATTEMPTS,
    // throwOnRequestTimeout: 이 SDK 판은 이것이 없으면 요청 시간 한도를 넘겨도 끊지 않는다(trust-svc kmsMacClient와 같다)
    requestHandler: { connectionTimeout: CONNECTION_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS, throwOnRequestTimeout: true },
  });
}

/** 라벨 키 pay를 받는 GenerateMac(HMAC_SHA_256). 요청 처리 중에는 부르지 않고 공용 라벨 키 링이 뒤에서 부른다 */
export function kmsMacClient(o: KmsClientOptions): LabelMacClient {
  const client = kmsClientOf(o);
  return {
    async mac(keyId, message) {
      const r = await client.send(new GenerateMacCommand({ KeyId: keyId, MacAlgorithm: 'HMAC_SHA_256', Message: message }));
      if (!r.Mac) throw new Error('GenerateMac 응답에 Mac이 없다');
      return r.Mac;
    },
  };
}

export function kmsDataKeyClient(o: KmsClientOptions): DataKeyClient {
  const client = kmsClientOf(o);
  return {
    async generateDataKey(keyId, context) {
      const r = await client.send(new GenerateDataKeyCommand({ KeyId: keyId, KeySpec: 'AES_256', EncryptionContext: { ...context } }));
      if (!r.Plaintext || !r.CiphertextBlob) {
        r.Plaintext?.fill(0);
        throw new Error('GenerateDataKey 응답에 데이터 키가 없다');
      }
      return { plaintext: r.Plaintext, wrapped: r.CiphertextBlob };
    },
    async decrypt(keyId, wrapped, context) {
      const r = await client.send(new DecryptCommand({ KeyId: keyId, CiphertextBlob: wrapped, EncryptionContext: { ...context } }));
      if (!r.Plaintext) throw new Error('Decrypt 응답에 데이터 키가 없다');
      return r.Plaintext;
    },
  };
}

/** KMS 별칭(alias/…, arn:…:alias/…)인가. 키 정책은 키에 붙으므로 키 ID나 키 ARN만 받는다(ADR-0428 결정 1·4) */
export function isKmsAlias(keyId: string): boolean {
  return keyId.startsWith('alias/') || keyId.includes(':alias/');
}

/**
 * KMS 흉내 서버 주소. 없으면 undefined(실제 KMS)
 * @throws Error local·ci 밖에 주소가 있음(운영이 흉내 서버를 부르지 않게, 시작 실패)
 */
export function kmsEndpointFromEnv(env: Record<string, string | undefined>): string | undefined {
  const endpoint = env[KMS_ENDPOINT_ENV];
  if (!endpoint) return undefined;
  const peaketEnv = env.PEAKET_ENV ?? 'prod';
  if (!ENDPOINT_ENVS.has(peaketEnv)) throw new Error(`${KMS_ENDPOINT_ENV}는 ${[...ENDPOINT_ENVS].join('·')}에서만 쓴다(지금 ${peaketEnv})`);
  return endpoint;
}
