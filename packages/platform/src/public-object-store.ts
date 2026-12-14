// 공개 파일을 S3에 올리는 공용 어댑터(HOT-012, ADR-0456 결정 9, docs/architecture.md §5 'S3 대기열 공개 파일 쓰기').
// 대기 상태 파일 사본(queue-svc)과 셔플 결과 파일(admission-ctrl)이 함께 쓴다. 키 꼴·마감·시도 수는 부르는 쪽이 정한다.
// - 마감은 다시 시도와 소켓을 기다린 시간까지 덮는다
// - 정한 꼴 밖의 키는 요청을 보내기 전에 던진다(한 버킷을 서비스 둘이 나눠 쓴다)
// - 오류에는 AWS 오류 글과 원인을 싣지 않는다(ARN·서명 머리가 있을 수 있다, ASVS v5.0.0-13.3.2)
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PlatformConfigError } from './config.js';

export interface PublicObjectPut {
  key: string;
  body: string;
  contentType: string;
  cacheControl: string;
  /** 주면 Expires 머리(초 단위)가 붙는다 */
  expiresAtMs?: number;
}

export type PublicObjectFailure = 'timeout' | 'denied' | 'throttled' | 'error';

export class PublicObjectStoreError extends Error {
  /** @param detail HTTP 상태, 소켓 오류 코드, 오류의 종류 이름 가운데 하나(AWS 오류 글이 아니다) */
  constructor(
    readonly reason: PublicObjectFailure,
    key: string,
    detail?: string,
  ) {
    super(`공개 파일을 올리지 못했다(${detail ? `${reason}, ${detail}` : reason}): ${key}`);
    this.name = 'PublicObjectStoreError';
  }
}

export interface PublicObjectStore {
  /** @throws RangeError 키가 정한 꼴이 아니다. @throws PublicObjectStoreError 올리지 못했다 */
  put(i: PublicObjectPut): Promise<void>;
  close(): void;
}

export interface PublicObjectStoreLimits {
  /** 쓸 수 있는 키의 꼴. 처음(^)과 끝($)까지 적고 g·y 표시는 쓰지 않는다 */
  keyPattern: RegExp;
  /** 시도 전부를 덮는 마감 */
  deadlineMs: number;
  maxAttempts: number;
  /** 동시에 여는 연결 수. 동시 쓰기 수보다 작으면 마감 안에서 줄을 선다(기본 50) */
  maxSockets?: number;
}

export interface S3PublicObjectStoreOptions extends PublicObjectStoreLimits {
  bucket: string;
  /** 기본 AWS_REGION, 없으면 ap-northeast-2 */
  region?: string;
  /** 흉내 서버 주소(local·ci만). 주면 경로 꼴 주소로 붙는다 */
  endpoint?: string;
}

/** SDK의 기본값과 같다 */
const DEFAULT_MAX_SOCKETS = 50;

export function s3PublicObjectStore(o: S3PublicObjectStoreOptions): PublicObjectStore {
  // 옵션 글이 아니라 만든 Agent를 준다. 이 SDK 판은 http의 Agent를 첫 요청 때 만들어, 함께 시작한 첫 요청들이 저마다 다른 Agent를 얻으면 연결 수 한도가 듣지 않는다
  const sockets = { keepAlive: true, maxSockets: o.maxSockets ?? DEFAULT_MAX_SOCKETS };
  const client = new S3Client({
    region: o.region ?? process.env.AWS_REGION ?? 'ap-northeast-2',
    retryMode: 'standard',
    maxAttempts: o.maxAttempts,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    requestHandler: { httpAgent: new HttpAgent(sockets), httpsAgent: new HttpsAgent(sockets) },
    // 주소를 코드로 주지 않으면 환경 값·설정 파일의 AWS_ENDPOINT_URL을 따르지 않는다
    ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
  });

  return {
    async put(i) {
      if (!o.keyPattern.test(i.key) || i.key.split('/').includes('..')) throw new RangeError('공개 파일의 키가 정한 꼴이 아니다');
      const abort = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const expired = new Promise<Failure>((resolve) => {
        timer = setTimeout(() => {
          // 결과를 먼저 정한 뒤 보낸 요청과 줄 선 요청을 끊는다
          resolve({ reason: 'timeout' });
          abort.abort();
        }, o.deadlineMs);
      });
      const command = new PutObjectCommand({
        Bucket: o.bucket,
        Key: i.key,
        Body: i.body,
        ContentType: i.contentType,
        CacheControl: i.cacheControl,
        ...(i.expiresAtMs === undefined ? {} : { Expires: new Date(i.expiresAtMs) }),
      });
      const sent = client.send(command, { abortSignal: abort.signal }).then(() => undefined, failureOf);
      try {
        const failure = await Promise.race([sent, expired]);
        if (failure) throw new PublicObjectStoreError(failure.reason, i.key, failure.detail);
      } finally {
        clearTimeout(timer);
      }
    },
    close: () => client.destroy(),
  };
}

interface Failure {
  reason: PublicObjectFailure;
  detail?: string;
}

function failureOf(err: unknown): Failure {
  const { code, name, $metadata } = (err ?? {}) as { code?: unknown; name?: unknown; $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;
  if (status === undefined) {
    // 답을 받지 못했거나 요청을 보내지 못했다. 글 대신 꼴이 맞는 이름만 남긴다
    if (typeof code === 'string' && SOCKET_CODE.test(code)) return { reason: 'error', detail: code };
    if (typeof name === 'string' && name !== 'Error' && ERROR_KIND.test(name)) return { reason: 'error', detail: name };
    return { reason: 'error' };
  }
  const detail = `HTTP ${status}`;
  if (status === 403) return { reason: 'denied', detail };
  if (status === 429 || status === 503) return { reason: 'throttled', detail };
  return { reason: 'error', detail };
}
/** ECONNRESET·ENOTFOUND 같은 Node 소켓 오류 코드 */
const SOCKET_CODE = /^E[A-Z0-9_]{2,40}$/;
/** CredentialsProviderError 같은 오류의 종류 이름 */
const ERROR_KIND = /^[A-Z][A-Za-z]{2,60}$/;

const BUCKET_ENV = 'PEAKET_QUEUE_FILES_BUCKET';
const ENDPOINT_ENV = 'PEAKET_QUEUE_FILES_S3_ENDPOINT';
const LOCAL_ENVS = ['local', 'ci'];
/** 버킷 이름. 점은 받지 않는다: 이름이 호스트가 되는 주소에서 TLS 인증서와 맞지 않는다(ADR-0456 결정 9) */
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/**
 * 대기열 공개 파일 버킷의 시작 조립. 버킷 환경 값이 없으면 undefined.
 * @throws PlatformConfigError 버킷 값이 이름 꼴이 아니거나(주소·ARN), 흉내 주소가 local·ci 밖에 있다(환경 이름이 없으면 운영으로 본다)
 */
export function queueFilesStoreFromEnv(env: Record<string, string | undefined>, limits: PublicObjectStoreLimits): PublicObjectStore | undefined {
  const bucket = env[BUCKET_ENV]?.trim();
  if (!bucket) return undefined;
  // 값은 글에 싣지 않는다
  if (!BUCKET_NAME.test(bucket)) throw new PlatformConfigError(`${BUCKET_ENV}는 S3 버킷의 이름이어야 한다(소문자·숫자·-, 3~63자. 주소나 ARN은 받지 않는다)`);
  const endpoint = env[ENDPOINT_ENV]?.trim();
  if (endpoint && !LOCAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new PlatformConfigError(`${ENDPOINT_ENV}(흉내 주소)는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  return s3PublicObjectStore({ ...limits, bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) });
}
