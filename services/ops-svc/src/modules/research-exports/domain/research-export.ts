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
 * 관제 콘솔의 fetch로 받는 요청인지 본다. 주소창 이동(Sec-Fetch-Mode: navigate)과 콘솔이 아닌 출처의 요청은 막는다(조사 원천 리플레이와 같은 규칙, ADR-0544).
 * 이 파일은 메모리에서만 읽고 내려받기로 남기지 않기 위한 조건이다(forensic-replay §6.3).
 */
export function researchFetchAllowed(headers: { mode?: string; site?: string; origin?: string }, consoleOrigin?: string): boolean {
  const mode = (headers.mode ?? '').toLowerCase();
  const site = (headers.site ?? '').toLowerCase();
  if ((mode === 'cors' || mode === 'same-origin') && site === 'same-origin') return true;
  return mode === 'cors' && site === 'same-site' && consoleOrigin !== undefined && headers.origin === consoleOrigin;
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

/** 한 파일에 담는 사건 수 상한(forensic-replay §4.3). 넘으면 잘라 내지 않고 실패로 닫는다 */
export const RESEARCH_MAX_EVENTS = 3_000_000;

/**
 * ClickHouse가 내는 칸 15개. 파일의 `seat`·`section` 두 칸 대신 `seat_id` 하나를 내고, 어댑터가 좌석맵 판으로 번호를 채운다(ADR-0526).
 * `session`은 회차 가명을 파일 안 번호로 바꾸는 창 함수라, 가명 원문은 ClickHouse 밖으로 나오지 않는다.
 */
export function researchSelectList(): readonly string[] {
  return RESEARCH_COLUMNS.filter((column) => column !== 'section').map((column) => {
    if (column === 'session') return 'toUInt32(dense_rank() OVER (ORDER BY session_ref)) AS session';
    if (column === 'seat') return 'seat_id';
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

/**
 * 실버에서 사건 일곱 종류를 뽑는 고정 문장(칸 매핑의 정본은 forensic-replay §4.1 '연구 원천의 칸 매핑', ADR-0526).
 * 사용자 값은 매개변수로만 보낸다. 시각은 판매 시작(saleStartMs) 기준 밀리초로 바꾼다.
 * - 결제 시작·실패·판매는 좌석 변경(PENDING·AVAILABLE·SOLD)에서 뽑는다. 결제 표와 티켓 표에는 주문 가명만 있어 구매 세션과 이을 수 없다.
 * - 판매 사건에 구매 세션이 비어 있으면 그 좌석을 마지막으로 잡은 세션을 쓴다. 그래도 없으면(우선 구매 보류 등) 싣지 않는다.
 */
export function researchQuery(i: { eventId: string; fromMs: number; toMs: number; saleStartMs: number }): {
  sql: string;
  params: { eventId: string; fromMs: number; toMs: number; saleStartMs: number };
} {
  const select = researchSelectList().join(',\n       ');
  const sql = `WITH
  purchase AS (
    SELECT purchase_session_ref, admission_ref, started_at
    FROM silver.slv_purchase_session
    WHERE event_id = {eventId:String} AND purchase_session_ref != ''
  ),
  admitted AS (
    SELECT admission_ref, any(purchase_session_ref) AS purchase_session_ref
    FROM purchase WHERE admission_ref != '' GROUP BY admission_ref
  ),
  queue AS (
    SELECT q.queue_entry_ref AS queue_entry_ref, q.entered_at AS entered_at, q.admitted_at AS admitted_at,
           a.purchase_session_ref AS purchase_session_ref,
           if(a.purchase_session_ref != '', a.purchase_session_ref, q.queue_entry_ref) AS session_ref
    FROM (
      SELECT queue_entry_ref, admission_ref, entered_at, admitted_at
      FROM silver.slv_queue_entry
      WHERE event_id = {eventId:String} AND queue_entry_ref != ''
    ) AS q
    LEFT JOIN admitted AS a ON a.admission_ref = q.admission_ref
  ),
  hold AS (
    SELECT purchase_session_ref AS session_ref, coalesce(held_at, occurred_at) AS at, seat_ids,
           multiIf(result = 'HELD', 1, result IN ('CONFLICT', 'RECENTLY_RELEASED'), 2, result = 'LIMIT', 3, 4) AS result_code,
           least(greatest(retry_no, 0), 255) AS retry_count, least(greatest(latency_ms, 0), 65535) AS latency
    FROM silver.slv_hold_attempt
    WHERE event_id = {eventId:String} AND purchase_session_ref != ''
  ),
  first_hold AS (
    SELECT h.session_ref AS session_ref,
           toUInt32(greatest(0, toUnixTimestamp64Milli(min(h.at)) - toUnixTimestamp64Milli(assumeNotNull(any(p.started_at))))) AS first_hold_ms
    FROM hold AS h INNER JOIN purchase AS p ON p.purchase_session_ref = h.session_ref
    WHERE p.started_at IS NOT NULL
    GROUP BY h.session_ref
  ),
  seat AS (
    SELECT occurred_at AS at, seat_id, type,
           lagInFrame(type) OVER seat_order AS previous_type,
           if(purchase_session_ref != '', purchase_session_ref,
              coalesce(anyLast(if(type = 'HELD', purchase_session_ref, NULL)) OVER seat_order, '')) AS session_ref
    FROM silver.slv_seat_change
    WHERE event_id = {eventId:String} AND seat_id != ''
    WINDOW seat_order AS (PARTITION BY seat_id ORDER BY occurred_at, kafka_partition, kafka_offset ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
  ),
  label AS (
    SELECT q.session_ref AS session_ref, toUInt8(argMax(l.category, l.occurred_at) = 'LABELED_BOT') AS bot
    FROM (
      SELECT queue_entry_ref, category, occurred_at
      FROM silver.slv_trust_label
      WHERE event_id = {eventId:String} AND queue_entry_ref != '' AND category IN ('LABELED_BOT', 'LABELED_HUMAN')
    ) AS l
    INNER JOIN queue AS q ON q.queue_entry_ref = l.queue_entry_ref
    GROUP BY q.session_ref
  ),
  events AS (
    SELECT assumeNotNull(entered_at) AS at, 7 AS kind, 1 AS stage, '' AS seat_id, session_ref, 0 AS result, 0 AS retry, 0 AS latency
    FROM queue WHERE entered_at IS NOT NULL
    UNION ALL
    SELECT assumeNotNull(admitted_at), 1, 2, '', session_ref, 0, 0, 0
    FROM queue WHERE admitted_at IS NOT NULL AND purchase_session_ref = ''
    UNION ALL
    SELECT assumeNotNull(started_at), 1, 2, '', purchase_session_ref, 0, 0, 0
    FROM purchase WHERE started_at IS NOT NULL
    UNION ALL
    SELECT at, 2, 3, arrayJoin(if(empty(seat_ids), [''], seat_ids)), session_ref, result_code, retry_count, latency
    FROM hold
    UNION ALL
    SELECT at, 3, 4, seat_id, session_ref, 0, 0, 0
    FROM seat WHERE type IN ('RELEASED', 'EXPIRED') AND previous_type NOT IN ('PENDING', 'SOLD', 'AVAILABLE')
    UNION ALL
    SELECT at, 4, 5, seat_id, session_ref, 0, 0, 0
    FROM seat WHERE type = 'PENDING'
    UNION ALL
    SELECT at, 6, 6, seat_id, session_ref, 6, 0, 0
    FROM seat WHERE type = 'AVAILABLE'
    UNION ALL
    SELECT at, 5, 7, seat_id, session_ref, 5, 0, 0
    FROM seat WHERE type = 'SOLD'
  ),
  shaped AS (
    SELECT toInt32(toUnixTimestamp64Milli(e.at) - {saleStartMs:Int64}) AS t_ms, toUInt8(e.kind) AS kind, e.stage AS stage, e.seat_id AS seat_id,
           e.session_ref AS session_ref, toUInt8(e.result) AS result, toUInt8(e.retry) AS retry, toUInt16(e.latency) AS latency_ms,
           if(e.kind IN (1, 2), f.first_hold_ms, toUInt32(0)) AS first_hold_ms, l.bot AS bot_tier
    FROM events AS e
    LEFT JOIN first_hold AS f ON f.session_ref = e.session_ref
    LEFT JOIN label AS l ON l.session_ref = e.session_ref
    WHERE e.session_ref != ''
      AND toUnixTimestamp64Milli(e.at) >= {saleStartMs:Int64} + {fromMs:Int64} AND toUnixTimestamp64Milli(e.at) < {saleStartMs:Int64} + {toMs:Int64}
  )
SELECT ${select}
FROM shaped
ORDER BY t_ms, stage, session_ref, seat_id
LIMIT ${RESEARCH_MAX_EVENTS + 1}
SETTINGS output_format_arrow_compression_method = 'none', output_format_arrow_low_cardinality_as_dictionary = 0
FORMAT ArrowStream`;
  return { sql, params: { eventId: i.eventId, fromMs: i.fromMs, toMs: i.toMs, saleStartMs: i.saleStartMs } };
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
 * main.ts의 환경 값 조립. 연결·판·키 값 넷 가운데 하나라도 없으면 연구 경로를 열지 않는다(404).
 * 승인한 결과서 판(쉼표 목록)이 비어 있는 것은 설정이 빠진 것이 아니라 '아직 승인 전'이다. 경로를 열고 403 pseudonymization-review-pending으로 답한다(forensic-replay §6.1).
 */
export function researchWiringFromEnv(env: Record<string, string | undefined>): ResearchWiring {
  const url = env.PEAKET_RESEARCH_CLICKHOUSE_URL;
  const user = env.PEAKET_RESEARCH_CLICKHOUSE_USER;
  const allowlistVersion = env.PEAKET_RESEARCH_ALLOWLIST_VERSION;
  const approved = env.PEAKET_RESEARCH_APPROVED_REVIEW_VERSIONS ?? '';
  const keyVersion = env.PEAKET_RESEARCH_PSEUDONYM_KEY_VERSION;
  if (!url || !user || !allowlistVersion || !keyVersion) return { enabled: false };
  return {
    enabled: true,
    config: {
      allowlistVersion,
      approvedReviewVersions: approved.split(',').map((v) => v.trim()).filter(Boolean),
      keyVersion,
    },
  };
}
