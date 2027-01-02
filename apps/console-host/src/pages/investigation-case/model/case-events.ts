// SCR-071 사건 기록 한 줄의 글(d5 §7.19 ⑧ '누가·언제·무엇을·왜'). 종류는 docs/data.md fraud_case_event.kind가 정한다.
// 모르는 종류는 코드를 보이지 않고 '그 밖의 기록'으로 적는다. 실행 때 가져오는 것이 없어 시험이 그대로 읽는다.
import { ACTION_LABELS, accountName, type CaseEvent, type CaseMember, type FraudAction } from './investigation-case';

export interface EventLine {
  /** 무엇을 */
  what: string;
  /** 왜·어떻게(없으면 null) */
  why: string | null;
}

/** 이름표와 시각 글은 화면이 넘긴다(이 파일은 화면 부품을 가져오지 않는다) */
export interface EventTexts {
  reasonOf: (category: string) => string;
  timeOf: (iso: string | null) => string;
}

const VERDICTS: Readonly<Record<string, string>> = { ACCEPTED: '인정', REJECTED: '불인정' };
const OBJECTION_VERDICTS: Readonly<Record<string, string>> = { ACCEPTED: '인정', REJECTED: '기각' };
const RELEASE_REASONS: Readonly<Record<string, string>> = {
  APPEAL_ACCEPTED: '소명을 인정해서',
  CASE_CLEARED: '사건을 정상 종료해서',
  MEMBER_REMOVED: '계정을 빼서',
  ACTION_DONE: '조치가 끝나서',
  ACTION_CLOSED: '조치 요청이 닫혀서',
  ENTRY_STARTED: '입장이 시작되어서',
  MAX_DEADLINE: '잠금 최대 기한이 지나서',
};
const CLEARED_REASONS: Readonly<Record<string, string>> = { ALL_APPEALS_ACCEPTED: '모든 계정의 소명 인정', ALL_MEMBERS_REMOVED: '모든 계정을 뺌' };
/** 시스템이 부수 일의 실패를 남긴 메모. 코드로 저장된다 */
const SYSTEM_NOTES: Readonly<Record<string, string>> = {
  NOTICE_FAILED: '고객 알림을 보내지 못했습니다',
  EVIDENCE_CREATE_FAILED: '증거 묶음을 저절로 만들지 못했습니다',
  LABEL_FAILED: '판정 라벨을 보내지 못했습니다',
  LOCK_RELEASE_FAILED: '양도 잠금을 풀지 못했습니다',
  LOCK_RELEASE_RETRIED: '풀지 못했던 양도 잠금을 다시 풀었습니다',
  COMPENSATION_CREATE_FAILED: '보상 건을 열지 못했습니다',
  COMPENSATION_ACCOUNT_UNKNOWN: '보상할 표의 계정을 찾지 못했습니다',
};

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** 조사관이 적은 메모인가. 의견·사유 범주 바꾸기와 시스템 메모도 같은 종류(NOTE)로 온다 */
export const isMemo = (e: CaseEvent): boolean => e.kind === 'NOTE' && e.actorId !== null && !e.detail?.field && !e.detail?.notification;

function whoOf(d: Record<string, unknown>, members: readonly CaseMember[]): string {
  if (d.party === 'HOLDER') return '표를 받은 분';
  return typeof d.accountId === 'string' ? accountName(members, d.accountId) : '계정';
}

function noteLine(e: CaseEvent, { reasonOf }: EventTexts): EventLine {
  if (e.detail?.field === 'investigatorOpinion') return { what: '조사관 의견을 고침', why: text(e.detail.value) };
  if (e.detail?.field === 'reasonCategory') return { what: '사유 범주를 바꿈', why: reasonOf(String(e.detail.value ?? '')) };
  if (e.detail?.notification) return { what: '받은 분에게 알리지 못함', why: null };
  if (isMemo(e)) return { what: '메모', why: e.note };
  return { what: SYSTEM_NOTES[e.note ?? ''] ?? e.note ?? '메모', why: null };
}

/** 사건 기록 한 줄을 사람이 읽는 글로 */
export function eventLine(e: CaseEvent, members: readonly CaseMember[], texts: EventTexts): EventLine {
  const d = e.detail ?? {};
  const who = whoOf(d, members);
  const reason = text(d.reason) ?? e.note;
  const action = ACTION_LABELS[d.action as FraudAction] ?? '조치';
  switch (e.kind) {
    case 'CREATED':
      return { what: '사건을 만들고 조사를 시작함', why: `사유 범주 ${texts.reasonOf(String(d.reasonCategory ?? ''))}` };
    case 'MEMBER_ADDED':
      return { what: `${who} · 묶음에 더함`, why: reason };
    case 'MEMBER_REMOVED':
      return { what: `${who} · 묶음에서 뺌`, why: reason };
    case 'NOTE':
      return noteLine(e, texts);
    case 'APPEAL_REQUESTED':
      return { what: `계정 ${count(d.accountIds)}개에 소명을 요청함`, why: `기한 ${texts.timeOf(text(d.dueAt))}${Number(d.notifiedHolderCount) > 0 ? ` · 표를 받은 분 ${Number(d.notifiedHolderCount)}명에게도 알림` : ''}` };
    case 'LOCK_APPLIED':
      return { what: `계정 ${count(d.accountIds)}개의 표 양도를 잠금`, why: `늦어도 ${texts.timeOf(text(d.expiresAt))}에 풀림` };
    case 'LOCK_RELEASED':
      return { what: `${who} · 양도 잠금이 풀림`, why: RELEASE_REASONS[String(d.releaseReason)] ?? null };
    case 'APPEAL_NOTICE_DELIVERED':
      return { what: `${who} · 소명 요청이 전달됨`, why: null };
    case 'APPEAL_NOTICE_FAILED':
      return { what: `${who} · 소명 요청이 전달되지 않음`, why: null };
    case 'APPEAL_DUE_EXTENDED':
      return { what: `${who} · 소명 기한을 미룸`, why: `새 기한 ${texts.timeOf(text(d.dueAt))}` };
    case 'APPEAL_RECEIVED':
      return { what: `${who} · ${d.party === 'HOLDER' ? '진술' : '소명'}을 냄`, why: null };
    case 'APPEAL_EXPIRED':
      return { what: `${who} · 기한까지 소명을 내지 않음`, why: null };
    case 'APPEAL_DECIDED':
      return { what: `${who} · 소명 ${VERDICTS[String(d.decision)] ?? '판단'}`, why: reason };
    case 'ACTION_REQUESTED':
      return { what: `${action} 승인을 요청함`, why: `계정 ${count(d.accountIds)}개${count(d.targets) > 0 ? ` · 표 ${count(d.targets)}장` : ''}` };
    case 'ACTION_APPROVED':
      return { what: d.approved === false ? `${action} 승인 뒤 실행하지 못함` : `${action} 요청을 승인함`, why: e.note };
    case 'ACTION_REJECTED':
      return { what: d.closeReason === 'WITHDRAWN' ? '조치 요청을 철회함' : '조치 요청을 반려함', why: reason };
    case 'ACTION_EXPIRED':
      return { what: '조치 요청이 기한이 지나 만료됨', why: null };
    case 'ACTION_CLOSED':
      return { what: '조치 요청이 닫힘', why: null };
    case 'ACTION_EXECUTED':
      return { what: `${action} 실행을 마침`, why: null };
    case 'ACTION_FAILED':
      return { what: `${action} 실행에 실패함`, why: null };
    case 'ACTIONED':
      return { what: d.reason === 'NO_ACTIONABLE_TICKETS' ? '취소할 수 있는 표가 없어 조치 없이 마침' : '조치됨으로 바뀜', why: null };
    case 'HOLDER_TICKETS_EXCLUDED':
      return { what: '받은 분의 표가 취소 대상에서 빠짐', why: null };
    case 'OBJECTION_RECEIVED':
    case 'OBJECTED':
      return { what: `${who} · 이의를 냄`, why: null };
    case 'OBJECTION_EXPIRED':
      return { what: `${who} · 이의 기한이 지난 뒤에 이의를 냄`, why: null };
    case 'OBJECTION_DECIDED':
      return { what: `${who} · 이의 ${OBJECTION_VERDICTS[String(d.decision)] ?? '판단'}`, why: reason };
    case 'PRIORITY_GRANTED':
      return { what: '취소한 표의 우선 구매 권리를 엶', why: null };
    case 'COMPENSATION_CASE_CREATED':
      return { what: '취소한 표의 보상 건을 엶', why: null };
    case 'REVERSED':
      return { what: '이의가 모두 인정되어 되돌림', why: null };
    case 'CLEARED':
      return { what: '정상 종료함', why: CLEARED_REASONS[String(d.reason)] ?? reason };
    case 'CLOSED':
      return { what: '이의 기한이 지나 사건을 닫음', why: null };
    case 'EVIDENCE_CREATED':
      return { what: '증거 묶음을 만듦', why: null };
    case 'CANCEL_DEADLINE_NOTICE':
      return { what: '취소 마감이 가까워 알림', why: null };
    case 'POST_MATCHED':
      return { what: '외부 게시물의 좌석이 이 묶음과 맞음', why: `맞은 티켓 ${count(d.ticketIds)}장` };
    default:
      return { what: '그 밖의 기록', why: null };
  }
}

/** 소명 요청 때 함께 알린, 표를 양도로 받아 가진 사람(계정 ID → 가진 표 수) */
export function holdersOf(events: readonly CaseEvent[]): ReadonlyMap<string, number> {
  const holders = new Map<string, number>();
  for (const e of events) {
    if (e.kind !== 'APPEAL_REQUESTED' || !Array.isArray(e.detail?.notifiedHolders)) continue;
    for (const h of e.detail.notifiedHolders as { accountId?: unknown; ticketIds?: unknown }[]) {
      if (typeof h.accountId === 'string') holders.set(h.accountId, Math.max(holders.get(h.accountId) ?? 0, count(h.ticketIds)));
    }
  }
  return holders;
}

/** 이 게시물의 좌석이 이 사건 묶음과 맞은 표 수 */
export const postMatchesOf = (events: readonly CaseEvent[], postId: string): number => {
  const matched = events.find((e) => e.kind === 'POST_MATCHED' && e.detail?.postId === postId);
  return count(matched?.detail?.ticketIds);
};
