// 분석 도우미의 환경 조립(docs/security/secrets-and-keys.md '분석 도우미 AI 접속 키', ASVS v5.0.0-13.2.4·13.3.1, ADR-0716).
// - 접속 키가 없거나 주소·모델 설정이 틀리면 그 AI는 꺼진 것이다. 시작을 막지 않는다.
// - 부르는 주소는 DeepSeek와 Anthropic 둘뿐이다. 다른 주소와 흉내 AI는 local·ci에서만 쓴다.
import { ClickHouseEventDirectory } from './adapters/clickhouse-event-directory.js';
import { ClickHouseReader } from './adapters/clickhouse-reader.js';
import { CLAUDE_MODEL, CLAUDE_URL, ClaudeClient, EFFORTS, type Effort } from './adapters/claude-client.js';
import { DEEPSEEK_MODEL, DEEPSEEK_URL, DeepSeekClient } from './adapters/deepseek-client.js';
import { RehearsalAi } from './adapters/rehearsal-ai.js';
import type { AiClient, AnalyticsReader, EventDirectory } from './domain/ports.js';
import { dollars, type SpendLimits } from './domain/spend.js';

export interface AssistantWiring {
  readonly reader: AnalyticsReader;
  readonly events: EventDirectory;
  readonly router?: AiClient;
  readonly sqlWriter?: AiClient;
  readonly limits: SpendLimits;
  readonly isRehearsal: boolean;
  readonly warnings: readonly string[];
}

type Env = Readonly<Record<string, string | undefined>>;

const MODEL = /^[a-z0-9][a-z0-9.-]{1,60}$/;
const MIN_CLICKHOUSE = '26.8.36.3';
const MONTHLY_USD = 10;
const SQL_MONTHLY_USD = 8;

const value = (raw: string | undefined): string | undefined => raw?.trim() || undefined;
const isLocalEnv = (env: Env): boolean => ['local', 'ci'].includes(env.PEAKET_ENV?.trim() ?? '');

/** 0보다 크고 정해 둔 상한보다 크지 않은 값만 받는다. 실수로 자릿수를 늘려 적어도 상한이 풀리지 않는다 */
function monthlyUsd(raw: string | undefined, standard: number): number {
  const usd = Number(value(raw) ?? standard);
  return Number.isFinite(usd) && usd > 0 && usd <= standard * 10 ? usd : standard;
}

interface ProviderEnv {
  readonly name: string;
  readonly key: string | undefined;
  readonly model: string;
  readonly url: string | undefined;
  readonly standardUrl: string;
}

/** 켤 수 있으면 접속 설정을, 아니면 까닭을 준다. 까닭에 값은 적지 않는다 */
function providerOf(p: ProviderEnv, isLocal: boolean): { readonly apiKey: string; readonly model: string; readonly baseUrl: string } | string | undefined {
  if (!p.key) return undefined;
  if (!MODEL.test(p.model)) return `${p.name}의 모델 이름이 틀려 끈다`;
  const baseUrl = p.url ?? p.standardUrl;
  if (!isLocal && baseUrl !== p.standardUrl) return `${p.name}의 주소가 정해 둔 곳이 아니라 끈다`;
  return { apiKey: p.key, model: p.model, baseUrl };
}

export interface AssistantLog {
  readonly storeErrorText: (code: number | null, text: string) => void;
}

/** 분석 저장소 주소가 없거나 꺼 두었으면 undefined이고, 경로는 '아직 켜지 않음'으로 답한다 */
export function assistantFromEnv(env: Env, log: AssistantLog, now: () => number = Date.now): AssistantWiring | undefined {
  const isLocal = isLocalEnv(env);
  const mode = value(env.PEAKET_ANALYSIS_ASSISTANT) ?? 'on';
  const baseUrl = value(env.PEAKET_ANALYTICS_CLICKHOUSE_URL);
  const isRehearsal = mode === 'rehearsal' && isLocal;
  if (!baseUrl || (mode !== 'on' && !isRehearsal)) return undefined;

  const reader = new ClickHouseReader({ baseUrl, password: env.PEAKET_ASSISTANT_CLICKHOUSE_PASSWORD ?? '', now, onErrorText: log.storeErrorText, ...(isLocal ? {} : { minVersion: MIN_CLICKHOUSE }) });
  const user = value(env.PEAKET_ANALYTICS_CLICKHOUSE_USER);
  const events = new ClickHouseEventDirectory(reader, { baseUrl, password: env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD ?? '', ...(user ? { user } : {}) });
  const totalUsd = monthlyUsd(env.PEAKET_ASSISTANT_MONTHLY_USD, MONTHLY_USD);
  const limits = { totalMicros: dollars(totalUsd), sqlMicros: dollars(Math.min(totalUsd, monthlyUsd(env.PEAKET_ASSISTANT_SQL_MONTHLY_USD, SQL_MONTHLY_USD))) };
  const common = { reader, events, limits, isRehearsal };
  if (isRehearsal) {
    const ai = new RehearsalAi();
    return { ...common, router: ai, sqlWriter: ai, warnings: [] };
  }

  const router = providerOf({ name: '지표 고르기 AI', key: value(env.PEAKET_ASSISTANT_API_KEY), model: value(env.PEAKET_ASSISTANT_MODEL) ?? DEEPSEEK_MODEL, url: value(env.PEAKET_ASSISTANT_API_URL), standardUrl: DEEPSEEK_URL }, isLocal);
  const sqlWriter = providerOf({ name: '조회 SQL 작성 AI', key: value(env.PEAKET_ASSISTANT_SQL_API_KEY), model: value(env.PEAKET_ASSISTANT_SQL_MODEL) ?? CLAUDE_MODEL, url: value(env.PEAKET_ASSISTANT_SQL_API_URL), standardUrl: CLAUDE_URL }, isLocal);
  const effort = value(env.PEAKET_ASSISTANT_SQL_EFFORT) ?? 'medium';
  const isEffort = (EFFORTS as readonly string[]).includes(effort);
  return {
    ...common,
    ...(typeof router === 'object' ? { router: new DeepSeekClient(router) } : {}),
    ...(typeof sqlWriter === 'object' && isEffort ? { sqlWriter: new ClaudeClient({ ...sqlWriter, effort: effort as Effort }) } : {}),
    warnings: [...[router, sqlWriter].filter((w): w is string => typeof w === 'string'), ...(isEffort ? [] : ['조회 SQL 작성 AI의 effort 값이 틀려 끈다'])],
  };
}
