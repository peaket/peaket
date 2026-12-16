// F-04-19 연구 갈래 내보내기의 순수 모델(동결 로컬, LCH-330).
// 정본: docs/features/forensic-replay.md §4.2·§6.3·§6.6·§7.2·§8(FX-T10·T17·T22),
// docs/security/asvs/forensic-replay.md 1.2.4·2.2.3·2.4.1·8.2.1·8.2.2·8.2.3·13.2.2·14.2.4·16.2.1·16.2.5·16.3.3.
// 이 파일은 저장소·HTTP·시계를 모른다. 서비스와 시험이 같은 값을 쓰도록 계산만 둔다.
// 입력은 회차·기간(판매 시작 기준 상대 밀리초)·계정·지정이고, 출력은 화면·파일·감사 기록에 실을 값이다.
// 저장·파일 만들기·정리 같은 실행은 application/research-exports.ts와 adapters가 맡는다.

/** 연구 내보내기 기간 상한. 판매 시작 뒤 30분까지만 낸다(forensic-replay §6.1 목적 문구) */
export const RESEARCH_WINDOW_MS = 1_800_000;
/** 계정 하루 요청 상한. 넘으면 429와 Retry-After로 닫는다 */
export const RESEARCH_DAILY_LIMIT = 5;
/** 내려받기 수명 30분. 파일은 메모리에만 두고 이 시간이 지나면 404다 */
export const RESEARCH_EXPORT_TTL_MS = 1_800_000;
/** 가명 기록 보존 90일. 회차 판매 종료 뒤 이 기간이 지나면 요청을 422로 거절한다 */
export const RESEARCH_RETENTION_MS = 90 * 86_400_000;
/** 거절 경보 문턱: 10분 안에 3번 거절되면 한 번 알린다 */
export const RESEARCH_DENIAL_ALERT_THRESHOLD = 3;
export const RESEARCH_DENIAL_ALERT_WINDOW_MS = 600_000;
/** 파일 크기 상한 200MB. 넘으면 내주지 않고 TOO_LARGE 실패(FAILED)로 닫는다 */
export const RESEARCH_MAX_FILE_BYTES = 200 * 1024 * 1024;
/** 출력 칸 16개. 이 순서가 Arrow 파일의 칸 순서이고 시험이 그대로 본다 */
export const RESEARCH_COLUMNS = [
  't_ms', 'kind', 'seat', 'section', 'session', 'result', 'retry', 'latency_ms',
  'first_hold_ms', 'entropy', 'net_type', 'asn', 'device_group', 'bot_tier', 'member', 'post_seat',
] as const;
export type ResearchColumn = (typeof RESEARCH_COLUMNS)[number];
export type ResearchExportStatus = 'PENDING' | 'READY' | 'FAILED';
export type ResearchExportOutcome = 'REQUESTED' | 'READY' | 'RECEIVED' | 'DENIED' | 'FAILED';
export type ResearchFileProblem = 'TOO_LARGE' | 'INVALID_ENVELOPE' | 'INVALID_COLUMNS' | 'INVALID_ROW_COUNT';

export interface ResearchActor {
  accountId: string;
  sessionId: string;
  role: string;
  designations: readonly string[];
}

export interface ResearchExportRecord {
  exportId: string;
  eventId: string;
  createdBy: string;
  createdBySessionId: string;
  createdByRole: string;
  fromMs: number;
  toMs: number;
  reason: string;
  allowlistVersion: string;
  keyVersion: string;
  status: ResearchExportStatus;
  createdAtMs: number;
  readyAtMs: number | null;
  expiresAtMs: number;
  rowCount: number;
  columns: readonly ResearchColumn[];
  failureType: string | null;
  saleEndsAtMs: number;
}

export interface ResearchWindowCheck {
  fromMs: number;
  toMs: number;
  saleEndsAtMs: number;
  nowMs: number;
}
export type ResearchWindowProblem = 'WINDOW_INVALID' | 'RETENTION_ENDED';

/**
 * 요청한 기간이 연구 갈래의 규칙 안인지 본다.
 * fromMs·toMs는 판매 시작 기준 상대 밀리초이고, 판매 시작 직후 30분을 넘을 수 없다.
 * 판매 종료 뒤 90일이 지났으면 보존 기간이 끝난 것이라 RETENTION_ENDED다.
 */
export function checkResearchWindow(i: ResearchWindowCheck): ResearchWindowProblem | null {
  const { fromMs, toMs, saleEndsAtMs, nowMs } = i;
  if (!Number.isInteger(fromMs) || !Number.isInteger(toMs)) return 'WINDOW_INVALID';
  if (fromMs < 0 || fromMs >= toMs || toMs > RESEARCH_WINDOW_MS) return 'WINDOW_INVALID';
  if (!Number.isFinite(saleEndsAtMs) || !Number.isFinite(nowMs)) return 'WINDOW_INVALID';
  if (nowMs > saleEndsAtMs + RESEARCH_RETENTION_MS) return 'RETENTION_ENDED';
  return null;
}

/** 요청을 센 날짜 키(UTC). 하루 상한의 경계는 한국 시간이 아니라 UTC 자정이다 */
export function researchDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** 오늘 만든 요청 수가 하루 상한(5)에 닿았는가 */
export function researchQuotaExceeded(createdToday: number): boolean {
  return createdToday >= RESEARCH_DAILY_LIMIT;
}

/**
 * 연구 내보내기를 열 수 있는 지정인지 본다. PSEUDONYM_HANDLER(가명정보 취급자)가 있어야 하고,
 * FRAUD_INVESTIGATOR(부정 거래 조사관)를 겸하면 조사 경로와 섞이지 않게 거절한다(ADR-0173 결정 8).
 */
export function researchDesignationProblem(designations: readonly string[]): 'pseudonym-handler-required' | null {
  if (designations.includes('PSEUDONYM_HANDLER') && !designations.includes('FRAUD_INVESTIGATOR')) return null;
  return 'pseudonym-handler-required';
}

/** 파일을 받을 수 있는 사람인가: 요청을 낸 계정과 그 세션만 받는다(링크를 다른 사람이 써도 403) */
export function researchExportSessionAllowed(r: ResearchExportRecord, a: ResearchActor): boolean {
  return r.createdBy === a.accountId && r.createdBySessionId === a.sessionId;
}

/**
 * 브라우저 fetch로 받는 요청인지 본다. 주소창 이동(Sec-Fetch-Mode: navigate)과 다른 출처에서 시작한 요청은 막는다.
 * 이 파일은 메모리에서만 읽고 내려받기로 남기지 않기 위한 조건이다(forensic-replay §6.3).
 */
export function researchFetchAllowed(headers: { mode?: string; site?: string }): boolean {
  const mode = (headers.mode ?? '').toLowerCase();
  const site = (headers.site ?? '').toLowerCase();
  return (mode === 'cors' || mode === 'same-origin') && site === 'same-origin';
}

export function researchOutputColumns(): readonly ResearchColumn[] {
  return RESEARCH_COLUMNS;
}

/**
 * 출력 칸을 ClickHouse 식으로 바꾼다. 가명·제거 대상 칸은 원천 값을 싣지 않는다.
 * entropy는 NaN, 범주·가명 칸(net_type·member·post_seat·asn·device_group)은 0으로 채운다(forensic-replay §4.2 검증 표의 RESEARCH 규칙).
 */
export function researchMaskExpression(column: ResearchColumn): string {
  switch (column) {
    case 'entropy':
      return "toFloat32('nan')";
    case 'net_type':
    case 'member':
    case 'post_seat':
      return 'toUInt8(0)';
    case 'asn':
    case 'device_group':
      return 'toUInt32(0)';
    default:
      return column;
  }
}

/** SELECT 목록 16개. `session`은 구매 세션 가명을 파일 안 번호로 바꾸는 창 함수다. */
export function researchSelectList(): readonly string[] {
  return RESEARCH_COLUMNS.map((column) => {
    if (column === 'session') return 'dense_rank() OVER (ORDER BY session_ref) AS session';
    return `${researchMaskExpression(column)} AS ${column}`;
  });
}

/**
 * 받은 파일이 연구 갈래의 Arrow 봉투(파일 앞뒤 `ARROW1`)와 칸·행 수 규칙을 지키는지 본다.
 * 크기부터 보고, 봉투가 깨졌거나 칸 순서·행 수가 틀리면 부르는 쪽이 내보내기를 FAILED로 닫는다.
 */
export function researchFileProblem(i: {
  byteLength: number;
  head: string;
  tail: string;
  columns: readonly string[];
  rowCount: number;
}): ResearchFileProblem | null {
  if (!Number.isInteger(i.byteLength) || i.byteLength < 0) return 'INVALID_ENVELOPE';
  if (i.byteLength > RESEARCH_MAX_FILE_BYTES) return 'TOO_LARGE';
  if (i.byteLength < 12 || i.head !== 'ARROW1' || i.tail !== 'ARROW1') return 'INVALID_ENVELOPE';
  if (i.columns.length !== RESEARCH_COLUMNS.length || i.columns.some((c, n) => c !== RESEARCH_COLUMNS[n])) return 'INVALID_COLUMNS';
  if (!Number.isInteger(i.rowCount) || i.rowCount < 0) return 'INVALID_ROW_COUNT';
  return null;
}

export function researchQuery(i: { eventId: string; fromMs: number; toMs: number }): {
  sql: string;
  params: { eventId: string; fromMs: number; toMs: number };
} {
  // 실제 ClickHouse 실행은 미실행이다. 문장은 고정이고 사용자 값은 매개변수로만 보낸다.
  // 표마다 한 번만 읽고, 공통 사건 모양으로 맞춘 뒤 마지막 SELECT가 researchSelectList()를 쓴다.
  const select = researchSelectList().join(',\n       ');
  const sql = `WITH
  queue AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_queue_entry
  ),
  purchase AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_purchase_session
  ),
  hold AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_hold_attempt
  ),
  seat_change AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_seat_change
  ),
  payment AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_payment_attempt
  ),
  ticket AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_ticket
  ),
  trust_label AS (
    SELECT event_id, t_ms, toUInt8(kind) AS kind, toUInt32(seat) AS seat, toUInt16(section) AS section,
           session_ref, toUInt8(result) AS result, toUInt8(retry) AS retry, toUInt16(latency_ms) AS latency_ms,
           toUInt32(first_hold_ms) AS first_hold_ms, toUInt8(bot_tier) AS bot_tier
    FROM silver.slv_trust_label
  ),
  events AS (
    SELECT * FROM queue UNION ALL SELECT * FROM purchase UNION ALL SELECT * FROM hold UNION ALL
    SELECT * FROM seat_change UNION ALL SELECT * FROM payment UNION ALL SELECT * FROM ticket UNION ALL
    SELECT * FROM trust_label
  )
SELECT ${select}
FROM events
WHERE event_id = {eventId:String} AND t_ms >= {fromMs:Int64} AND t_ms < {toMs:Int64}
SETTINGS output_format_arrow_compression_method = 'none', output_format_arrow_low_cardinality_as_dictionary = 0
FORMAT ArrowStream`;
  return { sql, params: { eventId: i.eventId, fromMs: i.fromMs, toMs: i.toMs } };
}

/** 최근 10분 창(nowMs 기준) 안의 거절 수. 경계는 창의 시작과 끝을 모두 포함한다 */
export function recentDenialCount(atMsList: readonly number[], nowMs: number, windowMs = RESEARCH_DENIAL_ALERT_WINDOW_MS): number {
  return atMsList.filter((at) => at >= nowMs - windowMs && at <= nowMs).length;
}

/** 거절 경보를 낼 때인가. 문턱에 처음 닿을 때만 참이라 같은 창에서 경보를 반복하지 않는다 */
export function denialAlertDue(count: number): boolean {
  return count === RESEARCH_DENIAL_ALERT_THRESHOLD;
}

export interface PseudonymizationUsage {
  exportId: string;
  fromMs: number;
  toMs: number;
  columns: readonly string[];
  rowCount: number;
  outcome: ResearchExportOutcome;
  problemType?: string;
}
export interface PseudonymizationLogRow {
  eventId: string;
  purpose: 'SCIENTIFIC_RESEARCH';
  items: string;
  keyVersion: string;
  usage: PseudonymizationUsage;
  processedFromMs: number;
  destroyDueAtMs: number;
}

/**
 * 가명정보 처리 기록 한 줄을 만든다. 목적은 SCIENTIFIC_RESEARCH로 고정하고, 파기 예정일은 판매 종료 + 90일이다.
 * 거절·실패에는 problemType을 함께 남겨 왜 처리하지 않았는지 기록에 남긴다.
 */
export function pseudonymizationLogRow(i: {
  record: ResearchExportRecord;
  saleEndsAtMs: number;
  outcome: ResearchExportOutcome;
  rowCount?: number;
  problemType?: string;
  nowMs: number;
}): PseudonymizationLogRow {
  const usage: PseudonymizationUsage = {
    exportId: i.record.exportId,
    fromMs: i.record.fromMs,
    toMs: i.record.toMs,
    columns: i.record.columns,
    rowCount: i.rowCount ?? i.record.rowCount,
    outcome: i.outcome,
  };
  if ((i.outcome === 'DENIED' || i.outcome === 'FAILED') && i.problemType !== undefined) usage.problemType = i.problemType;
  return {
    eventId: i.record.eventId,
    purpose: 'SCIENTIFIC_RESEARCH',
    items: '회차 가명 세션 번호, 구역·좌석, 단계 시각·결과·응답 지연, 사후 판정 등급',
    keyVersion: i.record.keyVersion,
    usage,
    processedFromMs: i.nowMs,
    destroyDueAtMs: i.saleEndsAtMs + RESEARCH_RETENTION_MS,
  };
}

/**
 * 연구 내보내기 감사 기록 한 줄. 결과를 action(요청·받기·거절·만들기 실패)으로 옮기고,
 * 실제 행 수는 받은(RECEIVED) 경우에만 싣고 그 밖에는 0이다(중간 상태의 행 수가 감사에 새지 않게).
 */
export function researchAuditRecord(i: {
  record: ResearchExportRecord;
  outcome: ResearchExportOutcome;
  problemType?: string;
  actorRole: string;
  nowMs: number;
}): { recordType: 'RESEARCH_EXPORT'; recordId: string; payload: Record<string, unknown>; nowMs: number } {
  const action = i.outcome === 'REQUESTED' ? 'CREATE' : i.outcome === 'RECEIVED' ? 'RECEIVE' : i.outcome === 'DENIED' ? 'DENY' : 'BUILD_FAILED';
  const payload: Record<string, unknown> = {
    action,
    accountId: i.record.createdBy,
    role: i.actorRole,
    eventId: i.record.eventId,
    fromMs: i.record.fromMs,
    toMs: i.record.toMs,
    columns: i.record.columns,
    rowCount: i.outcome === 'RECEIVED' ? i.record.rowCount : 0,
    reason: i.record.reason,
    outcome: i.outcome,
    atMs: i.nowMs,
  };
  if (i.problemType !== undefined) payload.problemType = i.problemType;
  return { recordType: 'RESEARCH_EXPORT', recordId: i.record.exportId, payload, nowMs: i.nowMs };
}

export interface ResearchWiring {
  enabled: boolean;
  config?: { allowlistVersion: string; approvedReviewVersions: readonly string[]; keyVersion: string };
}

/**
 * main.ts의 다섯 환경 값 조립. 하나라도 없으면 연구 경로를 열지 않는다(404).
 * approvedReviewVersions는 쉼표 목록이라 앞뒤 공백을 지우고 빈 항목을 버린다.
 */
export function researchWiringFromEnv(env: Record<string, string | undefined>): ResearchWiring {
  const url = env.PEAKET_RESEARCH_CLICKHOUSE_URL;
  const user = env.PEAKET_RESEARCH_CLICKHOUSE_USER;
  const allowlistVersion = env.PEAKET_RESEARCH_ALLOWLIST_VERSION;
  const approved = env.PEAKET_RESEARCH_APPROVED_REVIEW_VERSIONS;
  const keyVersion = env.PEAKET_RESEARCH_PSEUDONYM_KEY_VERSION;
  if (!url || !user || !allowlistVersion || !approved || !keyVersion) return { enabled: false };
  return {
    enabled: true,
    config: {
      allowlistVersion,
      approvedReviewVersions: approved.split(',').map((v) => v.trim()).filter(Boolean),
      keyVersion,
    },
  };
}
