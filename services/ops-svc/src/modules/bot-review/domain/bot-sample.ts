// 표본 후보 원장 사본 행 규칙·배정 시점(BOT-080 잔여, FR-049, ADR-0406, docs/features/bot-defense.md §13·§14).
// 판정 사건(TrustVerdict)·대기 기록 사건(QueueEntryRecord)을 사본 표 행으로 바꾼다. 가명으로 바꾸지 않고,
// 조사 칸(journeyId·deviceRef)과 원장이 쓰지 않는 칸은 싣지 않는다. 프레임워크·입출력이 없는 순수 규칙이다.
import { isUuid, REVIEW_R2_DUE_MS } from './bot-review.js';
import type { BotSampleQueueRow, BotSampleVerdictRow } from './ports.js';

/** 사본 적재가 읽는 토픽(텔레메트리 클러스터) */
export const BOT_SAMPLE_TOPICS = ['telemetry.trust-verdicts', 'telemetry.queue'] as const;

/** 배정은 오픈 24시간 뒤부터 [가정]. 온세일 대기가 끝나 통과 세션이 모인 뒤 뽑는다 */
export const ASSIGN_AFTER_OPEN_MS = 24 * 60 * 60 * 1000;

/** 원장 후보가 되는 실시간 적용 판정 */
const APPLIED_CATEGORIES = new Set(['PASS', 'CHALLENGED']);
/** 근거가 되는 판정(원장의 evidence_available): 대기 번호로 잇는다 */
const QUEUE_EVIDENCE_CATEGORIES = new Set(['CHALLENGE_FAILED', 'HONEYPOT', 'BLOCKED']);

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function isoOf(v: unknown): string | undefined {
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : Number.NaN;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
}

/** 판정 사건 하나 → 판정 사본 한 줄. 원장에 쓰지 않는 판정이면 undefined */
export function verdictCopyOf(v: Readonly<Record<string, unknown>>): BotSampleVerdictRow | undefined {
  const eventId = text(v.eventId).toLowerCase();
  const eventKey = text(v.eventKey).toLowerCase();
  const occurredAt = isoOf(v.occurredAt);
  if (!isUuid(eventId) || !isUuid(eventKey) || !occurredAt) return undefined;
  const category = text(v.category);
  const source = text(v.source);
  const shadow = v.shadow === true;
  const queueEntryId = text(v.queueEntryId);
  const pid = text(v.pid);
  const paired = text(v.pairedEventKey).toLowerCase();
  let keep = false;
  if (shadow) {
    // 그림자 판정: 짝 적용 판정 키로 잇는다
    keep = APPLIED_CATEGORIES.has(category) && isUuid(paired);
  } else if (source === 'REALTIME' && APPLIED_CATEGORIES.has(category)) {
    // 실시간 적용 판정: 대기 번호로 대기 기록(pid)과 잇는다
    keep = queueEntryId !== '';
  } else if (QUEUE_EVIDENCE_CATEGORIES.has(category)) {
    keep = queueEntryId !== '';
  } else if (category === 'LABELED_BOT' && source === 'POST_LABEL') {
    // 사후 봇 라벨은 pid로 잇는다(표본 검토 라벨은 원장이 만든 결과라 싣지 않는다)
    keep = pid !== '';
  }
  if (!keep) return undefined;
  return {
    event_id: eventId,
    event_key: eventKey,
    queue_entry_id: queueEntryId,
    // 실시간 판정의 pid는 쓰지 않는다(대기 기록의 pid를 쓴다). 사후 라벨만 pid를 싣는다
    pid: category === 'LABELED_BOT' ? pid : '',
    category,
    source,
    shadow: shadow ? 1 : 0,
    paired_event_key: shadow ? paired : '',
    occurred_at: occurredAt,
  };
}

/** 대기 기록 사건 하나 → 대기 기록 사본 한 줄 */
export function queueCopyOf(v: Readonly<Record<string, unknown>>): BotSampleQueueRow | undefined {
  const eventId = text(v.eventId).toLowerCase();
  const eventKey = text(v.eventKey).toLowerCase();
  const queueEntryId = text(v.queueEntryId);
  const pid = text(v.pid);
  const enteredAt = isoOf(v.enteredAt);
  if (!isUuid(eventId) || !isUuid(eventKey) || queueEntryId === '' || pid === '' || !enteredAt) return undefined;
  return { event_id: eventId, queue_entry_id: queueEntryId, pid, entered_at: enteredAt, event_key: eventKey };
}

/** 배정 시점: 오픈 24시간 뒤부터 R2(오픈 + 7일) 전까지 */
export function isAssignDue(openAtMs: number, nowMs: number): boolean {
  if (!Number.isFinite(openAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs >= openAtMs + ASSIGN_AFTER_OPEN_MS && nowMs < openAtMs + REVIEW_R2_DUE_MS;
}
