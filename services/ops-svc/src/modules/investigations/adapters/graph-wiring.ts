// F-04-15-graph-source 조립(SCR-071, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, docs/security/authz-matrix.md §4.3 5, ADR-0171.
// - ClickHouse `inv` 원천은 PEAKET_CLICKHOUSE_URL·PEAKET_INV_READER_PASSWORD가 둘 다 있을 때만 켠다.
//   PEAKET_INV_READER_USER 기본 inv_reader, PEAKET_INV_GRAPH_TIMEOUT_MS 기본 2,000ms(허용 200~10,000).
// - 자격이 하나만 있으면 어디서든 503이고, 둘 다 없으면 local·ci는 메모리 빈 그래프·그 밖은 503이다.
// - IP 원문 한도는 Redis가 있으면 Redis, 없으면 local·ci만 메모리이고 staging·prod·demo는 503이다.
// - 경고에는 이유와 환경 이름만 쓰고 URL·비밀번호는 쓰지 않는다.
import type { HotRedis } from '@peaket/platform';
import { ClickHouseGraphReader } from './clickhouse-graph-reader.js';
import { ClickHouseFraudGraph } from './clickhouse-fraud-graph.js';
import { ClickHouseStepTimes } from './clickhouse-step-times.js';
import { MemoryIpRevealLimiter, RedisIpRevealLimiter } from './ip-reveal-limiters.js';
import { MemoryFraudGraphNodeStore, MemoryFraudGraphSource } from './memory-fraud-graph.js';
import { UnavailableFraudGraphSource, UnavailableIpRevealLimiter } from './unavailable-graph.js';
import type { StepTimeSource } from '../domain/step-times.js';
import type { FraudGraphNodeStore, FraudGraphSource, IpRevealLimiter } from '../domain/ports.js';

export const DEFAULT_INV_GRAPH_TIMEOUT_MS = 2_000;
export const MIN_INV_GRAPH_TIMEOUT_MS = 200;
export const MAX_INV_GRAPH_TIMEOUT_MS = 10_000;

const envNameOf = (env: NodeJS.ProcessEnv): string => {
  const name = (env.PEAKET_ENV ?? 'local').trim();
  return name === '' ? 'local' : name;
};

const isLocal = (env: NodeJS.ProcessEnv): boolean => ['local', 'ci'].includes(envNameOf(env));

const timeoutOf = (env: NodeJS.ProcessEnv, warnings: string[], envName: string): number => {
  const raw = env.PEAKET_INV_GRAPH_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_INV_GRAPH_TIMEOUT_MS;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= MIN_INV_GRAPH_TIMEOUT_MS && value <= MAX_INV_GRAPH_TIMEOUT_MS) return value;
  warnings.push(`inv-graph-timeout-ms-invalid: ${envName}`);
  return DEFAULT_INV_GRAPH_TIMEOUT_MS;
};

export interface FraudGraphSourceWiring {
  /** 자격이 둘 다 있으면 ClickHouse 읽기. 없으면 fallback을 쓴다 */
  readonly reader?: ClickHouseGraphReader;
  /** true면 자격이 없거나 하나뿐이라 503으로 닫는다. false이고 reader가 없으면 메모리 빈 그래프다 */
  readonly unavailable: boolean;
  readonly warnings: readonly string[];
}

/** 증거 묶음이 inv를 읽는 한도. 읽기 사용자 프로필의 질의 60초(0002_inv_users.sql)보다 조금 길다 */
export const EVIDENCE_READ_TIMEOUT_MS = 65_000;

/** 회차의 단계 기록 전체에서 사건 계정의 여정을 고르므로 그래프보다 길게 둔다 [가정] */
export const STEP_TIMES_READ_TIMEOUT_MS = 10_000;

/** 증거 묶음용 inv 읽기. 그래프와 같은 자격이고 한도만 길다. 자격이 없거나 주소가 틀리면 undefined */
export const evidenceReaderFromEnv = (env: NodeJS.ProcessEnv): ClickHouseGraphReader | undefined => readerFromEnv(env, EVIDENCE_READ_TIMEOUT_MS);

function readerFromEnv(env: NodeJS.ProcessEnv, timeoutCapMs: number): ClickHouseGraphReader | undefined {
  const url = (env.PEAKET_CLICKHOUSE_URL ?? '').trim();
  const password = env.PEAKET_INV_READER_PASSWORD ?? '';
  if (url === '' || password === '') return undefined;
  try {
    return new ClickHouseGraphReader({ baseUrl: url, user: (env.PEAKET_INV_READER_USER ?? '').trim() || 'inv_reader', password, timeoutCapMs });
  } catch {
    return undefined;
  }
}

/** ClickHouse inv 자격 세 갈래(없음·하나뿐·둘 다). 경고에는 이유와 환경 이름만 쓴다(계획 §3.8) */
export function fraudGraphWiringFromEnv(env: NodeJS.ProcessEnv): FraudGraphSourceWiring {
  const envName = envNameOf(env);
  const warnings: string[] = [];
  const url = (env.PEAKET_CLICKHOUSE_URL ?? '').trim();
  const password = env.PEAKET_INV_READER_PASSWORD ?? '';
  const user = (env.PEAKET_INV_READER_USER ?? '').trim() || 'inv_reader';
  const timeoutCapMs = timeoutOf(env, warnings, envName);
  if (url === '' && password === '') {
    // local·ci의 메모리 대역은 정상 설정이라 경고하지 않는다(그 밖은 503이라 이유를 남긴다)
    if (!isLocal(env)) warnings.push(`clickhouse-url-missing: ${envName}`);
    return { unavailable: !isLocal(env), warnings };
  }
  if (url === '') {
    warnings.push(`clickhouse-url-missing: ${envName}`);
    return { unavailable: true, warnings };
  }
  if (password === '') {
    warnings.push(`inv-reader-password-missing: ${envName}`);
    return { unavailable: true, warnings };
  }
  try {
    return { reader: new ClickHouseGraphReader({ baseUrl: url, user, password, timeoutCapMs }), unavailable: false, warnings };
  } catch {
    // 주소가 URL이 아니어도 원문을 경고·응답에 싣지 않는다
    warnings.push(`clickhouse-url-invalid: ${envName}`);
    return { unavailable: true, warnings };
  }
}

export interface IpRevealLimiterWiring {
  readonly limiter: IpRevealLimiter;
}

/** Redis가 있으면 Redis 한도(모든 파드 공용), 없으면 local·ci만 메모리·그 밖은 503이다 */
export function ipRevealLimiterWiringFromEnv(env: NodeJS.ProcessEnv, redis?: Pick<HotRedis, 'evalScript'>): IpRevealLimiterWiring {
  if (redis) return { limiter: new RedisIpRevealLimiter(redis) };
  return { limiter: isLocal(env) ? new MemoryIpRevealLimiter() : new UnavailableIpRevealLimiter() };
}

export interface FraudGraphAssemblyOptions {
  readonly env: NodeJS.ProcessEnv;
  /** main.ts가 이미 만든 tenantRedis ?? reauthRedis를 넘긴다(새 연결 없음) */
  readonly redis?: Pick<HotRedis, 'evalScript'>;
  /** DB가 있으면 DrizzleFraudGraphNodeStore, 없으면 메모리 표다 */
  readonly nodeStore?: FraudGraphNodeStore;
  readonly now?: () => number;
}

export interface FraudGraphAssembly {
  readonly graph: FraudGraphSource;
  readonly graphLimiter: IpRevealLimiter;
  /** 자격이 없으면 없다. 부르는 쪽이 503으로 닫는다 */
  readonly stepTimes?: StepTimeSource;
  readonly warnings: readonly string[];
}

export async function assembleFraudGraph(o: FraudGraphAssemblyOptions): Promise<FraudGraphAssembly> {
  const wiring = fraudGraphWiringFromEnv(o.env);
  const graph: FraudGraphSource = wiring.reader
    ? new ClickHouseFraudGraph({ reader: wiring.reader, nodeStore: o.nodeStore ?? new MemoryFraudGraphNodeStore() })
    : wiring.unavailable
      ? new UnavailableFraudGraphSource()
      : new MemoryFraudGraphSource();
  const { limiter } = ipRevealLimiterWiringFromEnv(o.env, o.redis);
  const stepTimes = readerFromEnv(o.env, STEP_TIMES_READ_TIMEOUT_MS);
  return { graph, graphLimiter: limiter, ...(stepTimes ? { stepTimes: new ClickHouseStepTimes(stepTimes) } : {}), warnings: wiring.warnings };
}
