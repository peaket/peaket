// 관제 SSE 모듈의 시작 조립(ADR-0360, F-03-3 ADR-0371 결정 1·7). main.ts·AppModule을 고치지 않으려고 LiveModule.register 안에서 환경 값을 읽는다.
// - PEAKET_PROMETHEUS_URL: 클러스터 안 Prometheus 주소(위젯 값·T-30분 점검 원천). 없으면 위젯 값은 늘 source-unavailable, 점검 항목은 확인할 수 없음이다(local·시험).
//   F-02-1(명령 dry-run)도 같은 이름·같은 뜻으로 읽는다.
// - PEAKET_QUEUE_REDIS_URL 또는 PEAKET_QUEUE_REDIS_CLUSTER_URLS(쉼표): 대기열 Redis(자동 제어 상태 q:{…}:ctl을 읽기만 한다, 읽기 전용 사용자). 없으면 control은 unknown이다.
//   이름과 뜻은 admission-ctrl과 같다.
// - PEAKET_CORE_HTTP_URL: core-svc 내부 판매 설정(회차 단계). 없으면 readiness가 503이다.
// - PEAKET_TICKET_GRPC_URL: ticket-svc 업무 gRPC(회차 입장 현황). 없으면 입장 현황 조회가 503이다.
// - PEAKET_IDENTITY_GRPC_URL: identity-svc(기기에 스태프가 로그인했는가). 없으면 입장 현황에서 그 칸만 빈다.
// - PEAKET_SENTRY_API_URL·PEAKET_SENTRY_API_TOKEN·PEAKET_SENTRY_ORG: 오류 도구의 읽기 API. 하나라도 없으면 '새로 생긴 오류'가 늘 source-unavailable이다.
// staging·prod(그 밖의 환경 이름 포함)는 앞의 셋 가운데 하나라도 없으면 시작하지 않는다(local·ci·demo만 닫힌 대역, 계획 6-3·6-7).
import { internalGrpcTokenFromEnv, loadLogPseudonymizer, type LogPseudonymizer, type PlatformLogger } from '@peaket/platform';
import { NOT_IN_ENV_ENVS } from '../readiness/index.js';
import type { GateStatusReader, WidgetSource } from './domain/ports.js';
import { GateStatusBoard } from './application/gate-status-board.js';
import { GrpcSignedInDevices } from './adapters/grpc-signed-in-devices.js';
import { GrpcTicketGateStatus } from './adapters/grpc-ticket-gate-status.js';
import { PrometheusQuery } from './adapters/prometheus-judgement-sources.js';
import { PrometheusScanJudgeTime } from './adapters/prometheus-scan-judge-time.js';
import { PrometheusWidgetSource, UnavailableWidgetSource } from './adapters/prometheus-widget-source.js';

export const PROMETHEUS_URL_ENV = 'PEAKET_PROMETHEUS_URL';
export const QUEUE_REDIS_URL_ENV = 'PEAKET_QUEUE_REDIS_URL';
export const QUEUE_REDIS_CLUSTER_URLS_ENV = 'PEAKET_QUEUE_REDIS_CLUSTER_URLS';
export const CORE_HTTP_URL_ENV = 'PEAKET_CORE_HTTP_URL';
export const TICKET_GRPC_URL_ENV = 'PEAKET_TICKET_GRPC_URL';
export const IDENTITY_GRPC_URL_ENV = 'PEAKET_IDENTITY_GRPC_URL';
/** 원천이 없어도 뜨는 환경(닫힌 대역) */
export const LIVE_OPEN_ENVS = ['local', 'ci', 'demo'] as const;

export interface LiveWiring {
  /** 환경 이름(PEAKET_ENV, 없으면 플랫폼 설정이 local·ci로 본 시험 조립만 ci, 그 밖은 prod) */
  readonly envName: string;
  readonly prometheusUrl?: string;
  readonly queueRedis?: { readonly url?: string; readonly clusterUrls?: readonly string[] };
  readonly coreUrl?: string;
  readonly internalToken?: string;
  /** 클라우드 전용 점검 항목을 '이 환경에 없음'으로 보이는가(local·ci·demo) */
  readonly cloudLocal: boolean;
}

const trimmed = (v: string | undefined): string | undefined => (v?.trim() ? v.trim() : undefined);

/**
 * 환경 값으로 원천 주소를 고른다. staging·prod에서 원천 주소가 없으면 그 이름을 담아 던진다(시작하지 않는다).
 * @param platformLocal 플랫폼 설정이 local·ci로 본 조립인가(INTERNAL_TOKEN_REQUIRED가 false)
 */
export function liveWiringOf(env: Record<string, string | undefined>, platformLocal: boolean): LiveWiring {
  const envName = trimmed(env.PEAKET_ENV) ?? (platformLocal ? 'ci' : 'prod');
  const prometheusUrl = trimmed(env[PROMETHEUS_URL_ENV]);
  const url = trimmed(env[QUEUE_REDIS_URL_ENV]);
  const clusterUrls = (env[QUEUE_REDIS_CLUSTER_URLS_ENV] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const coreUrl = trimmed(env[CORE_HTTP_URL_ENV]);
  const internalToken = trimmed(env.PEAKET_INTERNAL_TOKEN);
  if (!(LIVE_OPEN_ENVS as readonly string[]).includes(envName)) {
    const missing = [
      ...(prometheusUrl ? [] : [PROMETHEUS_URL_ENV]),
      ...(url || clusterUrls.length > 0 ? [] : [`${QUEUE_REDIS_URL_ENV}(또는 ${QUEUE_REDIS_CLUSTER_URLS_ENV})`]),
      ...(coreUrl ? [] : [CORE_HTTP_URL_ENV]),
    ];
    if (missing.length > 0) throw new Error(`${missing.join('·')}가 없다. ${envName}에서는 T-30분 점검·자동 제어 상태 원천 없이 관제 흐름을 열지 않는다(ADR-0371 결정 3·7)`);
  }
  return {
    envName,
    ...(prometheusUrl ? { prometheusUrl } : {}),
    ...(clusterUrls.length > 0 ? { queueRedis: { clusterUrls } } : url ? { queueRedis: { url } } : {}),
    ...(coreUrl ? { coreUrl } : {}),
    ...(internalToken ? { internalToken } : {}),
    cloudLocal: (NOT_IN_ENV_ENVS as readonly string[]).includes(envName),
  };
}

/**
 * 판정자 가명 함수(로그 가명 키, ADR-0053 결정 1·ADR-0371 결정 5). 환경 이름은 위에서 고른 값을 쓴다.
 * 키는 판정을 기록할 때 처음 읽고 그 뒤로는 같은 함수를 쓴다. 모듈을 만들 때 읽으면 키 없이 뜨는 조립(데모·시험)이 판정과 관계없이 깨진다.
 * 운영 쪽 환경(demo·staging·prod)에서 키가 없거나 틀리면 그 판정 기록이 PlatformConfigError로 실패한다(가명 없이 남기지 않는다).
 * 시작 때의 닫힘 실패는 platform createService가 같은 키로 이미 맡는다
 */
export function judgeAccountRefOf(env: Record<string, string | undefined>, w: LiveWiring): (accountId: string) => string {
  let pseudonymizer: LogPseudonymizer | undefined;
  return (accountId) => {
    pseudonymizer ??= loadLogPseudonymizer({ ...env, PEAKET_ENV: w.envName }).pseudonymizer;
    return pseudonymizer.ref(accountId);
  };
}

/** 회차 입장 현황의 원천. ticket-svc 주소가 없으면 undefined다(조회가 503). identity-svc나 지표 창고가 없으면 그쪽 칸만 비운다 */
export function gateStatusReaderFromEnv(env: Record<string, string | undefined>, w: Pick<LiveWiring, 'prometheusUrl'>, logger?: PlatformLogger): GateStatusReader | undefined {
  const address = trimmed(env[TICKET_GRPC_URL_ENV]);
  if (!address) return undefined;
  const internalToken = internalGrpcTokenFromEnv(env);
  const ticket = new GrpcTicketGateStatus({ address, ...(internalToken ? { internalToken } : {}) });
  const identityAddress = trimmed(env[IDENTITY_GRPC_URL_ENV]);
  const signedIn = identityAddress ? new GrpcSignedInDevices(identityAddress) : undefined;
  return new GateStatusBoard({
    ticket,
    ...(signedIn ? { signedIn } : {}),
    ...(w.prometheusUrl ? { judgeTime: new PrometheusScanJudgeTime(PrometheusQuery.fromUrl(w.prometheusUrl)) } : {}),
    onError: (what, err) => logger?.warn({ what, err: err instanceof Error ? err.message : String(err) }, '입장 현황의 한 칸을 읽지 못했다'),
    onClose: () => {
      ticket.close();
      signedIn?.close();
    },
  });
}

/** 환경 값으로 원격 위젯 둘의 원천을 고른다 */
export function widgetSourcesFromEnv(env: Record<string, string | undefined>): WidgetSource[] {
  const url = trimmed(env[PROMETHEUS_URL_ENV]);
  return [url ? PrometheusWidgetSource.fromUrl(url) : new UnavailableWidgetSource()];
}
