// 엣지 저장소 mode:entry(명령 6 '몰릴 때 순번 나눠 주기')를 쓰기 전용 함수(services/edge-flag-writer의 mode 배포, AWS Lambda)로 쓴다(ADR-0234 결정 5, ADR-0456 결정 1·2·5, ADR-0659).
// 이 서비스에는 저장소 권한이 없다. 만료 상한은 함수도 다시 본다.
// AWS 오류 글·함수의 본문은 오류에 싣지 않는다(서명 키 이름·ARN이 있을 수 있다, ASVS v5.0.0-13.3.2).
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { PlatformConfigError } from '@peaket/platform';
import type { EntryModeStore, EntryModeValue } from '../domain/edge-ports.js';

const FUNCTION_ENV = 'PEAKET_ENTRY_MODE_WRITER_FUNCTION';
const ENDPOINT_ENV = 'PEAKET_LAMBDA_ENDPOINT';
const LOCAL_ENVS = ['local', 'ci'];
/** 별칭까지 붙은 함수 ARN. 별칭 이름에는 `$`가 없어 $LATEST가 걸러진다 */
const ALIAS_ARN = /^arn:aws:lambda:([a-z]{2}(?:-[a-z]+)+-[0-9]):[0-9]{12}:function:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,128}$/;
/** 한 번 부르는 마감 [가정]. 함수 안의 저장소 마감 1.5초보다 길다(ADR-0456 결정 5) */
const CALL_DEADLINE_MS = 1_900;

/** 값이 써졌다고 확인하지 못했다. 까닭은 함수가 정한 짧은 이름뿐이다 */
export class EntryModeUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`엣지 진입 모드를 쓰지 못했다(${reason})`);
    this.name = 'EntryModeUnavailable';
  }
}

export interface LambdaEntryModeOptions {
  /** 별칭까지 붙은 mode 함수 ARN */
  readonly functionArn: string;
  readonly region: string;
  /** 흉내 주소(local·ci만) */
  readonly endpoint?: string;
}

export class LambdaEntryMode implements EntryModeStore {
  readonly #client: LambdaClient;

  constructor(private readonly o: LambdaEntryModeOptions) {
    this.#client = new LambdaClient({
      region: o.region,
      // 다시 하기는 운영자가 화면에서 한다
      maxAttempts: 1,
      // 흉내 주소에는 진짜 AWS 자격을 보내지 않는다
      ...(o.endpoint ? { endpoint: o.endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : { ignoreConfiguredEndpointUrls: true }),
    });
  }

  /** @throws EntryModeUnavailable 써졌다고 확인하지 못했다 */
  async write(value: EntryModeValue): Promise<void> {
    const payload = JSON.stringify({ schema: 1, key: 'mode:entry', value: JSON.stringify({ on: value.on, expireAtMs: value.expireAtMs }) });
    const failure = failureOf(await this.#invoke(payload));
    if (failure) throw new EntryModeUnavailable(failure);
  }

  close(): void {
    this.#client.destroy();
  }

  async #invoke(payload: string): Promise<string> {
    const signal = AbortSignal.timeout(CALL_DEADLINE_MS);
    try {
      const r = await this.#client.send(new InvokeCommand({ FunctionName: this.o.functionArn, InvocationType: 'RequestResponse', Payload: payload }), { abortSignal: signal });
      return r.FunctionError ? '' : (r.Payload?.transformToString() ?? '');
    } catch {
      throw new EntryModeUnavailable(signal.aborted ? 'timeout' : 'call-failed');
    }
  }
}

const REASON = /^[a-z_]{1,32}$/;

/** 함수의 답(ADR-0456 결정 2)에서 실패 까닭을 읽는다. 써졌으면 undefined */
function failureOf(body: string): string | undefined {
  let answer: { schema?: unknown; result?: unknown; reason?: unknown } | null;
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    return 'bad_response';
  }
  if (answer?.schema !== 1) return 'bad_response';
  if (answer.result === 'WRITTEN') return undefined;
  if (answer.result !== 'REJECTED' && answer.result !== 'UNAVAILABLE') return 'bad_response';
  return typeof answer.reason === 'string' && REASON.test(answer.reason) ? answer.reason : 'unknown';
}

/**
 * 시작 조립: 함수 환경 값이 없으면 undefined.
 * @throws PlatformConfigError 함수 ARN이 별칭까지 붙은 꼴이 아니거나, 흉내 주소가 local·ci 밖에 있다
 */
export function entryModeFromEnv(env: Record<string, string | undefined>): LambdaEntryMode | undefined {
  const functionArn = env[FUNCTION_ENV]?.trim();
  if (!functionArn) return undefined;
  const region = ALIAS_ARN.exec(functionArn)?.[1];
  if (!region) throw new PlatformConfigError(`${FUNCTION_ENV}은 별칭까지 붙은 Lambda 함수 ARN이어야 한다($LATEST는 받지 않는다)`);
  const endpoint = env[ENDPOINT_ENV]?.trim();
  // 환경 이름이 없으면 운영으로 본다
  if (endpoint && !LOCAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new PlatformConfigError(`${ENDPOINT_ENV}(흉내 주소)는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  return new LambdaEntryMode({ functionArn, region, ...(endpoint ? { endpoint } : {}) });
}
