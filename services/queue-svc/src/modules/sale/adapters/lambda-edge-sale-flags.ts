// 엣지 매진 표시를 쓰기 전용 함수(services/edge-flag-writer, AWS Lambda)로 쓴다(HOT-012, ADR-0234·0456 결정 2·5).
// 이 서비스에는 저장소 권한이 없다. 판 비교와 한도 확인은 함수가 하고, 여기서는 부르고 답을 포트의 말로 옮긴다.
// AWS 오류 글·함수의 본문은 로그와 오류에 싣지 않는다(서명 키 이름·ARN이 있을 수 있다, ASVS v5.0.0-13.3.2).
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { PlatformConfigError } from '@peaket/platform';
import { EDGE_FLAG_KEY_PREFIX, EDGE_FLAG_REJECT_REASONS, type EdgeFlagEntry, EdgeFlagRejected, type EdgeFlagRejectReason, EdgeFlagsUnavailable, type EdgePutResult, type EdgeSaleFlags } from '../domain/edge.js';

/** 함수를 부른 결과(docs/observability.md §5 '엣지 매진 표시 신호'). 함수의 not_found와 HTTP 404는 error다 */
export const EDGE_WRITER_RESULTS = ['written', 'newer_stored', 'rejected', 'conflict', 'timeout', 'denied', 'throttled', 'bad_response', 'error'] as const;
export type EdgeWriterResult = (typeof EDGE_WRITER_RESULTS)[number];

/** 한 번 부르는 마감 [가정]. 함수 안의 1.5초보다 길고 맞추기의 쓰기 마감(EDGE_FLAG_PUT_DEADLINE_MS)보다 짧다(ADR-0456 결정 5) */
const CALL_DEADLINE_MS = 1_900;

const FUNCTION_ENV = 'PEAKET_EDGE_WRITER_FUNCTION';
const ENDPOINT_ENV = 'PEAKET_LAMBDA_ENDPOINT';
const LOCAL_ENVS = ['local', 'ci'];
/** 별칭까지 붙은 함수 ARN. 별칭 이름에는 `$`가 없어 $LATEST가 걸러진다 */
const ALIAS_ARN = /^arn:aws:lambda:([a-z]{2}(?:-[a-z]+)+-[0-9]):[0-9]{12}:function:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,128}$/;

export interface LambdaEdgeSaleFlagsOptions {
  /** 별칭까지 붙은 함수 ARN */
  functionArn: string;
  region: string;
  /** 흉내 주소(local·ci만) */
  endpoint?: string;
  /** 부를 때마다 한 번 */
  onResult?: (r: EdgeWriterResult) => void;
}

export class LambdaEdgeSaleFlags implements EdgeSaleFlags {
  readonly #client: LambdaClient;

  constructor(private readonly o: LambdaEdgeSaleFlagsOptions) {
    this.#client = new LambdaClient({
      region: o.region,
      // 다시 하기는 맞추기(EdgeFlagSync)가 notice를 다시 읽어 한다
      maxAttempts: 1,
      ...(o.endpoint ? { endpoint: o.endpoint } : { ignoreConfiguredEndpointUrls: true }),
    });
  }

  async put(entry: EdgeFlagEntry): Promise<EdgePutResult> {
    if (!entry.key.startsWith(EDGE_FLAG_KEY_PREFIX)) throw new RangeError(`엣지 매진 표시의 키는 ${EDGE_FLAG_KEY_PREFIX}로 시작해야 한다`);
    const { result, rejectReason } = await this.#invoke(JSON.stringify({ schema: 1, key: entry.key, value: entry.value }));
    this.o.onResult?.(result);
    if (rejectReason) throw new EdgeFlagRejected(rejectReason);
    if (result === 'written') return 'WRITTEN';
    if (result === 'newer_stored') return 'NEWER_STORED';
    throw new EdgeFlagsUnavailable(`쓰기 함수 호출 결과: ${result}`);
  }

  close(): void {
    this.#client.destroy();
  }

  async #invoke(payload: string): Promise<Outcome> {
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => {
        // 결과를 먼저 정한 뒤 끊는다. 함수가 늦게 써도 판 비교를 함수가 하므로 새 판을 덮지 못한다
        resolve({ result: 'timeout' });
        abort.abort();
      }, CALL_DEADLINE_MS);
    });
    const answered = this.#client
      .send(new InvokeCommand({ FunctionName: this.o.functionArn, InvocationType: 'RequestResponse', Payload: payload }), { abortSignal: abort.signal })
      .then((r): Outcome => (r.FunctionError ? BAD_RESPONSE : outcomeOf(r.Payload?.transformToString() ?? '')), (err: unknown): Outcome => ({ result: resultOfError(err) }));
    try {
      return await Promise.race([answered, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** 한 번 부른 결과. rejectReason은 거절일 때만 있다 */
interface Outcome {
  result: EdgeWriterResult;
  rejectReason?: EdgeFlagRejectReason;
}
const BAD_RESPONSE: Outcome = { result: 'bad_response' };

const UNAVAILABLE_RESULTS: Readonly<Record<string, EdgeWriterResult>> = { conflict: 'conflict', timeout: 'timeout', denied: 'denied', quota: 'throttled', not_found: 'error', error: 'error' };

/** 함수의 답(ADR-0456 결정 2)을 읽는다. 정한 모양이 아니면 bad_response다 */
function outcomeOf(body: string): Outcome {
  let answer: { schema?: unknown; result?: unknown; reason?: unknown } | null;
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    return BAD_RESPONSE;
  }
  if (answer?.schema !== 1) return BAD_RESPONSE;
  switch (answer.result) {
    case 'WRITTEN':
      return { result: 'written' };
    case 'NEWER_STORED':
      return { result: 'newer_stored' };
    case 'REJECTED':
      return { result: 'rejected', rejectReason: rejectReasonOf(answer.reason) };
    case 'UNAVAILABLE':
      return typeof answer.reason === 'string' && Object.hasOwn(UNAVAILABLE_RESULTS, answer.reason) ? { result: UNAVAILABLE_RESULTS[answer.reason]! } : BAD_RESPONSE;
    default:
      return BAD_RESPONSE;
  }
}

/** 모르는 까닭의 글은 옮기지 않는다 */
const rejectReasonOf = (reason: unknown): EdgeFlagRejectReason => EDGE_FLAG_REJECT_REASONS.find((known) => known === reason) ?? 'unknown';

function resultOfError(err: unknown): EdgeWriterResult {
  const { name, $metadata } = (err ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;
  if (status === 429 || name === 'TooManyRequestsException') return 'throttled';
  if (status === 403) return 'denied';
  return 'error';
}

/**
 * 시작 조립: 함수 환경 값이 없으면 undefined(엣지 표시 없이 원본 410만으로 돈다).
 * @throws PlatformConfigError 함수 ARN이 별칭까지 붙은 꼴이 아니거나, 흉내 주소가 local·ci 밖에 있다
 */
export function edgeSaleFlagsFromEnv(env: Record<string, string | undefined>, o: { onResult?: (r: EdgeWriterResult) => void } = {}): LambdaEdgeSaleFlags | undefined {
  const functionArn = env[FUNCTION_ENV]?.trim();
  if (!functionArn) return undefined;
  const region = ALIAS_ARN.exec(functionArn)?.[1];
  if (!region) throw new PlatformConfigError(`${FUNCTION_ENV}은 별칭까지 붙은 Lambda 함수 ARN이어야 한다($LATEST는 받지 않는다)`);
  const endpoint = env[ENDPOINT_ENV]?.trim();
  // 환경 이름이 없으면 운영으로 본다
  if (endpoint && !LOCAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new PlatformConfigError(`${ENDPOINT_ENV}(흉내 주소)는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  return new LambdaEdgeSaleFlags({ functionArn, region, ...(endpoint ? { endpoint } : {}), ...(o.onResult ? { onResult: o.onResult } : {}) });
}
