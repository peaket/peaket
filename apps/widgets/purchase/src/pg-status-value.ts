// 위젯 값(openapi OpsWidgetPurchasePgStatusSummary)을 '결제사' 위젯의 화면 글자로 바꾼다(ADR-0360 결정 9).
// 원천은 payment-svc 지표(결제사 라벨)라 회차와 무관하다. 승인 호출 p99는 callP99Seconds, 결제 확정 소요 p99는 direct 경로를 큰 숫자로,
// direct+retry_queue 전체 p99는 '전체(재시도 포함) p99 …' 줄로 그린다(observability §5).
// 지금 승인 호출이 많은 결제사를 먼저 그린다. 회차의 기본·대체 배정은 이 값에 없으므로 기본·대체라고 적지 않는다. 가져오는 것이 없는 순수 모듈이라 Node 내장 시험 실행기로 그대로 읽는다.

/** 위젯 키(ops-svc WIDGET_KEYS와 같은 이름) */
export const PG_STATUS_KEY = 'purchase-pg-status.summary';

export interface PgRow {
  pg: string;
  limitRatio: number | null;
  circuitOpen: boolean | null;
  inflight: number | null;
  /** 지금 허용하는 동시 승인 호출 수. limitRatio(처음 상한 대비 남겨 둔 비율, 평소 100)와 다른 값이다 */
  concurrencyLimit?: number | null;
  /** 최근 5분 승인율 */
  approvalRatio?: number | null;
  saturatedPerMin: number | null;
  /** 결제사 승인 호출 p99(초). 값을 모르면 null */
  callP99Seconds?: number | null;
  /** 승인 요청 시작→결과 확정 p99(초, direct 경로). 값을 모르면 null */
  confirmP99DirectSeconds?: number | null;
  /** direct+retry_queue 전체 결제 확정 p99(초). 값을 모르면 null */
  confirmP99AllSeconds?: number | null;
}

export interface PgStatusValue {
  widgetKey: string;
  source: 'prometheus';
  at: string;
  eventId: string | null;
  pgs?: readonly PgRow[];
  error?: 'source-unavailable';
}

/** 화면 글자(PgStatusWidget의 data와 같은 모양) */
export interface PgStatusText {
  primary: {
    name: string;
    approval: string;
    callP99: string;
    confirmP99: string;
    /** '전체(재시도 포함) p99 …' 작은 줄 */
    confirmP99All: string;
    limitUse: string;
    overLimit: string;
    state: { text: string; warning?: boolean };
  };
  fallback: { name: string; status: string };
}

const DASH = '—';
/** 지표 라벨 → 화면 이름 */
const PG_NAMES: Record<string, string> = { toss: '토스페이먼츠', tosspayments: '토스페이먼츠', portone: '포트원', simulator: '시험 결제사' };
const nameOf = (pg: string) => PG_NAMES[pg.toLowerCase()] ?? pg;
/** 초를 소수 한 자리 글자로. 값이 없거나 유한하지 않으면 0이 아니라 '—'다(NaN·undefined를 화면에 내지 않는다) */
const secondsOf = (v: number | null | undefined): string => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(1)}초` : DASH);

export function isUnavailable(v: { error?: string } | null | undefined): boolean {
  return !v || v.error === 'source-unavailable';
}

function stateOf(r: PgRow): { text: string; warning?: boolean } {
  if (r.circuitOpen === true) return { text: '서킷 열림', warning: true };
  if (r.saturatedPerMin !== null && r.saturatedPerMin > 0) return { text: '호출 상한에 막힘', warning: true };
  return { text: '정상' };
}

const percentOf = (ratio: number | null | undefined, digits = 0): string => (typeof ratio === 'number' && Number.isFinite(ratio) ? `${(ratio * 100).toFixed(digits)}%` : DASH);

/** 한도 사용률: 돌고 있는 승인 호출 ÷ 지금 허용하는 수 */
const limitUseOf = ({ inflight, concurrencyLimit }: PgRow): string => (inflight !== null && concurrencyLimit ? percentOf(inflight / concurrencyLimit) : DASH);

/** 시험 결제사의 지표는 운영에서도 0으로 늘 나온다. 쓰지 않으면 뺀다 */
const isIdleSimulator = (r: PgRow): boolean => r.pg.toLowerCase() === 'simulator' && !r.inflight && typeof r.approvalRatio !== 'number';

export function pgStatusTextOf(v: PgStatusValue): PgStatusText {
  const rows = (v.pgs ?? []).filter((r) => !isIdleSimulator(r)).sort((a, b) => (b.inflight ?? -1) - (a.inflight ?? -1) || (a.pg < b.pg ? -1 : a.pg > b.pg ? 1 : 0));
  const primary = rows[0];
  const fallback = rows[1];
  return {
    primary: primary
      ? {
          name: nameOf(primary.pg),
          approval: percentOf(primary.approvalRatio, 1),
          callP99: secondsOf(primary.callP99Seconds),
          confirmP99: secondsOf(primary.confirmP99DirectSeconds),
          confirmP99All: `전체(재시도 포함) p99 ${secondsOf(primary.confirmP99AllSeconds)}`,
          limitUse: limitUseOf(primary),
          overLimit: primary.saturatedPerMin === null ? DASH : `분당 ${Math.round(primary.saturatedPerMin).toLocaleString('ko-KR')}건`,
          state: stateOf(primary),
        }
      : {
          name: '결제사 지표 없음',
          approval: DASH,
          callP99: DASH,
          confirmP99: DASH,
          confirmP99All: `전체(재시도 포함) p99 ${DASH}`,
          limitUse: DASH,
          overLimit: DASH,
          state: { text: DASH },
        },
    fallback: fallback
      ? { name: nameOf(fallback.pg), status: fallback.circuitOpen === true ? '서킷 열림' : `진행 중 호출 ${fallback.inflight === null ? DASH : Math.round(fallback.inflight)}건` }
      : { name: '대체 결제사', status: '지표 없음' },
  };
}

/** 'n초 전'(5초 넘으면 경고, frontend §3.10) */
export function freshnessOf(atIso: string, nowMs: number): { text: string; stale: boolean } {
  const s = Math.max(0, Math.round((nowMs - Date.parse(atIso)) / 1000));
  return { text: `${s}초 전`, stale: s > 5 };
}
