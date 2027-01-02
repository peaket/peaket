// 조사 적재기가 읽는 공연일 목록(ConfigMap inv-event-dates)을 회차 일정으로 다시 쓰는 작업(ADR-0729, RC-02, docs/streaming.md §6.4).
// 10분마다 CronJob(deploy/jobs-trust/inv-event-dates.yaml)이 ops-svc 이미지 안의 이 파일을 띄운다.
// core-svc에서 승인된 회차의 오픈 일정과 공연 시작 시각을 읽는다. 하나라도 읽지 못하면 쓰지 않는다. 빠진 회차의 기록은 공연일을 몰라 버려지기 때문이다.
// 끝 코드: 0 성공, 2 설정 오류, 3 읽거나 쓰지 못함(앞 목록이 그대로 남는다).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createExternalHttpClient, createPlatformLogger, type ExternalHttpClient, systemClock } from '@peaket/platform';
import { corePerformanceDates } from './purge-job.js';
import type { PerformanceDateOf } from './purge.js';

type Env = Record<string, string | undefined>;

const DAY_MS = 86_400_000;
/** 오픈한 지 이보다 오래된 회차와 이보다 먼 오픈은 묻지 않는다 [가정]. 오픈부터 공연까지 1년을 넘기지 않는다고 본다 */
const OPENED_WITHIN_MS = 365 * DAY_MS;
const OPENS_WITHIN_MS = 90 * DAY_MS;
/** 공연이 끝나고 이만큼 지난 회차는 뺀다. 원래 IP를 두는 기한과 같아, 그 뒤에 온 기록은 쌓지 않는다 */
const KEEP_AFTER_PERFORMANCE_MS = 30 * DAY_MS;
/** core-svc의 목록은 200행까지만 답한다. 넘으면 구간을 반으로 나누되 하루보다 잘게 나누지 않는다 */
const MIN_RANGE_MS = DAY_MS;
const CONCURRENCY = 8;

export const CONFIG_MAP = 'inv-event-dates';
/** ConfigMap의 칸 이름이자 적재기가 읽는 파일 이름(deploy/workloads/inv-ingest/values.yaml) */
export const CONFIG_KEY = 'event-dates.json';

export interface EventDatesConfig {
  env: string;
  coreUrl: string;
  internalToken: string;
  kubernetesUrl: string;
  namespace: string;
  tokenFile: string;
}

const SERVICE_ACCOUNT_TOKEN = '/var/run/secrets/kubernetes.io/serviceaccount/token';

export function loadEventDatesConfig(env: Env): EventDatesConfig {
  const need = ['PEAKET_ENV', 'PEAKET_CORE_HTTP_URL', 'PEAKET_INTERNAL_TOKEN', 'POD_NAMESPACE'] as const;
  const missing = need.filter((k) => !env[k]);
  if (missing.length > 0) throw new Error(`inv-event-dates 설정이 비었다: ${missing.join(', ')}`);
  return {
    env: env.PEAKET_ENV!,
    coreUrl: env.PEAKET_CORE_HTTP_URL!,
    internalToken: env.PEAKET_INTERNAL_TOKEN!,
    // 클러스터 안 이름. 인증서는 NODE_EXTRA_CA_CERTS로 믿는 클러스터 CA가 낸다
    kubernetesUrl: env.PEAKET_KUBERNETES_URL || 'https://kubernetes.default.svc',
    namespace: env.POD_NAMESPACE!,
    tokenFile: env.PEAKET_KUBERNETES_TOKEN_FILE || SERVICE_ACCOUNT_TOKEN,
  };
}

/** [fromMs, toMs) 안에 오픈하는 승인된 회차 */
export type OpeningEventsOf = (fromMs: number, toMs: number) => Promise<string[]>;

export function coreOpeningEvents(client: Pick<ExternalHttpClient, 'request'>, internalToken: string): OpeningEventsOf {
  const list: OpeningEventsOf = async (fromMs, toMs) => {
    const res = await client.request({
      method: 'GET',
      path: '/internal/v1/events/onsale-opens',
      query: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
      headers: { 'x-peaket-internal-token': internalToken },
    });
    if (res.ok) return ((await res.json()) as { items: { eventId: string }[] }).items.map((i) => i.eventId);
    const tooMany = res.status === 400 && ((await res.json()) as { detail?: string }).detail === 'too-many-rows';
    if (!tooMany || toMs - fromMs <= MIN_RANGE_MS) throw new Error(`core-svc가 회차 일정에 ${res.status}로 답했다`);
    const middleMs = fromMs + Math.floor((toMs - fromMs) / 2);
    return [...(await list(fromMs, middleMs)), ...(await list(middleMs, toMs))];
  };
  return list;
}

/** 지금 쌓일 수 있는 회차의 공연일. 회차 ID 차례로 돌려주어 내용이 같으면 글도 같다 */
export async function collectEventDates(o: { opening: OpeningEventsOf; dateOf: PerformanceDateOf; nowMs: number }): Promise<Map<string, string>> {
  const oldest = new Date(o.nowMs - KEEP_AFTER_PERFORMANCE_MS).toISOString().slice(0, 10);
  // 추가 오픈이 있는 회차는 목록에 두 번 나온다
  const eventIds = [...new Set(await o.opening(o.nowMs - OPENED_WITHIN_MS, o.nowMs + OPENS_WITHIN_MS))].sort();
  const dates = new Map<string, string>();
  for (let i = 0; i < eventIds.length; i += CONCURRENCY) {
    const part = eventIds.slice(i, i + CONCURRENCY);
    const found = await Promise.all(part.map((eventId) => o.dateOf(eventId)));
    part.forEach((eventId, n) => {
      const date = found[n];
      if (date && date >= oldest) dates.set(eventId, date);
    });
  }
  return dates;
}

/** ConfigMap의 그 칸만 바꾼다. 껍데기는 배포 정의가 만들고, 이 작업에는 이 ConfigMap 하나를 고치는 권한만 있다 */
export async function writeEventDates(client: Pick<ExternalHttpClient, 'request'>, o: { namespace: string; token: string; dates: ReadonlyMap<string, string> }): Promise<void> {
  const res = await client.request({
    method: 'PATCH',
    path: '/api/v1/namespaces/{namespace}/configmaps/{name}',
    params: { namespace: o.namespace, name: CONFIG_MAP },
    query: { fieldManager: CONFIG_MAP },
    headers: { 'content-type': 'application/merge-patch+json', authorization: `Bearer ${o.token}` },
    body: JSON.stringify({ data: { [CONFIG_KEY]: JSON.stringify({ events: Object.fromEntries(o.dates) }) } }),
  });
  if (!res.ok) throw new Error(`쿠버네티스 API가 ConfigMap ${CONFIG_MAP} 고치기에 ${res.status}로 답했다`);
}

export async function eventDatesMain(env: Env): Promise<number> {
  const logger = createPlatformLogger({ service: 'inv-ingest', env: env.PEAKET_ENV ?? 'local', version: env.PEAKET_VERSION ?? '0.0.0', clock: systemClock, level: 'info' }).child({ job: CONFIG_MAP });
  let c: EventDatesConfig;
  try {
    c = loadEventDatesConfig(env);
  } catch (err) {
    logger.error({ err }, '공연일 목록 작업을 시작하지 못했다');
    return 2;
  }
  try {
    const core = createExternalHttpClient({ provider: 'core-svc', baseUrl: c.coreUrl, timeoutCapMs: 5_000 });
    const kubernetes = createExternalHttpClient({ provider: 'kubernetes', baseUrl: c.kubernetesUrl, timeoutCapMs: 5_000 });
    const dates = await collectEventDates({ opening: coreOpeningEvents(core, c.internalToken), dateOf: corePerformanceDates(core, c.internalToken), nowMs: systemClock.now() });
    await writeEventDates(kubernetes, { namespace: c.namespace, token: readFileSync(c.tokenFile, 'utf8').trim(), dates });
    logger.info({ kind: 'inv-event-dates', events: dates.size }, '공연일 목록을 다시 썼다');
    return 0;
  } catch (err) {
    logger.error({ err }, '공연일 목록을 다시 쓰지 못해 앞 목록이 남는다');
    return 3;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await eventDatesMain(process.env);
}
