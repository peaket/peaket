// 쓰기 함수의 조립과 한 호출(ADR-0456 결정 1~5). 배포 진입점은 lambda.ts다.
import { cloudFrontKvs } from './adapters/cloudfront-kvs.js';
import { writeEdgeFlag, type WriteOutcome } from './application/write-edge-flag.js';
import { configFromEnv } from './config.js';
import type { EdgeWriteResponse } from './domain/contract.js';
import { checkRequest } from './domain/rules.js';

export type { EdgeWriteResponse } from './domain/contract.js';

/** 저장소 작업 전체의 마감 [가정]. 부르는 쪽의 1.9초보다 먼저 끝나야 까닭이 전해진다(ADR-0456 결정 5) */
const STORE_DEADLINE_MS = 1_500;
/** 함수 제한 시간에 닿기 전에 답하려고 남겨 두는 시간 [가정] */
const REPLY_MARGIN_MS = 100;

export interface WriterDeps {
  clock?: { now(): number };
  /** 시험만: 흉내 저장소 호스트의 이름 풀기와 소켓 설정(SDK requestHandler 옵션) */
  requestHandler?: object;
  /** 기본은 표준 출력 한 줄 JSON */
  log?: (line: string) => void;
  random?: () => number;
}
export interface InvocationContext {
  getRemainingTimeInMillis?(): number;
}

/** @throws Error 환경 값이 틀렸다(함수가 뜨지 않는다) */
export function createHandler(env: Record<string, string | undefined>, deps: WriterDeps = {}): (event: unknown, context?: InvocationContext) => Promise<EdgeWriteResponse> {
  const { scope, kvsArn, region, endpoint } = configFromEnv(env);
  const store = cloudFrontKvs({ arn: kvsArn, region, ...(endpoint ? { endpoint } : {}), ...(deps.requestHandler ? { requestHandler: deps.requestHandler } : {}) });
  const clock = deps.clock ?? Date;
  const random = deps.random ?? Math.random;
  const log = deps.log ?? ((line: string) => void process.stdout.write(`${line}\n`));

  return async (event, context) => {
    const startedAt = performance.now();
    const now = clock.now();
    const checked = checkRequest(scope, event, now);
    const { response, attempts }: WriteOutcome = checked.ok
      ? await writeEdgeFlag(store, { scope, key: checked.key, entry: checked.entry }, { now, deadlineMs: deadlineOf(context), random })
      : { response: { schema: 1, result: 'REJECTED', reason: checked.reason }, attempts: 0 };
    log(
      JSON.stringify({
        event: 'edge_flag_write',
        scope,
        // 규칙에 어긋난 키는 글을 남기지 않는다(서명 키 이름일 수 있다)
        key: checked.key ?? '(rejected)',
        result: response.result,
        ...('reason' in response ? { reason: response.reason } : {}),
        attempts,
        ms: Math.round(performance.now() - startedAt),
      }),
    );
    return response;
  };
}

function deadlineOf(context: InvocationContext | undefined): number {
  const remaining = context?.getRemainingTimeInMillis?.() ?? Infinity;
  return Math.max(0, Math.min(STORE_DEADLINE_MS, remaining - REPLY_MARGIN_MS));
}
