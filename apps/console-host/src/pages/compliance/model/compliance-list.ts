// SCR-032 탭의 목록 줄: 통보와 자료 요청 두 목록을 한 순서로 합치고, 건마다 제목·상태·기한 글을 만든다.
import { kstDateTime } from '@/shared/lib/kst';
import { complianceStatusLabel, DATA_KIND_LABELS, deadlineView, INCIDENT_KIND_LABELS, incidentDutyView, incidentStatusLabel, REQUESTER_LABELS, type ComplianceTab } from './compliance';
import type { ListSort } from './compliance-queries';
import { arr, text } from './raw-values';

type Item = Record<string, unknown>;

export interface LoadedList {
  readonly items: readonly Item[];
  /** 아직 받지 않은 쪽이 있다 */
  readonly hasMore: boolean;
}

const requestIdOf = (item: Item): string => text(item.noticeId) || text(item.requestId);

function compareOf(sort: ListSort): (a: Item, b: Item) => number {
  // 등록 시각은 응답에 없다. ID가 시각 순(UUIDv7)이라 거꾸로 견준다
  const byLatest = (a: Item, b: Item) => (requestIdOf(a) < requestIdOf(b) ? 1 : requestIdOf(a) > requestIdOf(b) ? -1 : 0);
  if (sort === 'LATEST') return byLatest;
  const dueOf = (item: Item) => Date.parse(text(item.dueAt)) || Number.MAX_SAFE_INTEGER;
  return (a, b) => dueOf(a) - dueOf(b);
}

/**
 * 저마다 정렬된 목록 둘을 한 순서로 합친다. 한쪽에 받지 않은 쪽이 남았으면 그쪽이 닿은 곳까지만 보인다.
 * 그 뒤를 미리 보이면, 더 급한 건이 아직 오지 않았는데 빠짐없이 순서대로인 것처럼 읽힌다
 */
export function mergeLists(lists: readonly LoadedList[], sort: ListSort): Item[] {
  const compare = compareOf(sort);
  const ends = lists.flatMap(({ items, hasMore }) => (hasMore && items.length > 0 ? [items[items.length - 1]!] : []));
  return lists
    .flatMap(({ items }) => items)
    .sort(compare)
    .filter((item) => ends.every((end) => compare(item, end) <= 0));
}

export interface ComplianceRowView {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly isDone: boolean;
  readonly detail: string;
  /** 기한이 지났거나 2시간 안이다 */
  readonly isUrgent: boolean;
}

function dueText(dueAt: string, nowMs: number): { text: string; isUrgent: boolean } {
  const view = deadlineView(dueAt, nowMs);
  if (view.tone === 'none') return { text: view.text, isUrgent: false };
  return { text: `${kstDateTime(dueAt)}까지 · ${view.text}`, isUrgent: view.tone === 'danger' || view.tone === 'overdue' };
}

function requestRow(item: Item, nowMs: number): ComplianceRowView {
  const isNotice = Boolean(item.noticeId);
  const status = text(item.status);
  const isDone = isNotice ? status !== 'OPEN' : status === 'SUBMITTED' || status === 'REFUSED';
  const kind = isNotice ? `게시물 통보 · ${REQUESTER_LABELS[text(item.requester)] ?? '기관'}` : `자료 요청 · ${DATA_KIND_LABELS[text(item.kind)] ?? '자료 종류 확인 필요'}`;
  const due = dueText(text(item.dueAt), nowMs);
  return {
    // 두 목록이 섞여 앞에 어느 쪽인지 붙인다(use-compliance-read가 같은 꼴로 읽는다)
    id: `${isNotice ? 'N' : 'D'}:${requestIdOf(item)}`,
    title: text(item.agencyName) || '기관 이름 없음',
    status: complianceStatusLabel(isNotice ? 'notice' : 'data', status),
    isDone,
    detail: isDone ? `${kind} · 기한 ${kstDateTime(text(item.dueAt))}` : `${kind} · ${due.text}`,
    isUrgent: !isDone && due.isUrgent,
  };
}

/** 의무 목록을 받은 역할에는 가장 급한 의무를, 요약만 받은 역할에는 가장 가까운 기한만 적는다 */
function incidentDueText(item: Item, nowMs: number): { text: string; isUrgent: boolean } {
  if (!text(item.nextDueAt)) return { text: '남은 기한 없음', isUrgent: false };
  const next = incidentDutyView(item, nowMs).find((d) => !d.doneAt && d.dueAt === item.nextDueAt);
  if (next) return { text: `${next.label} · ${next.text}`, isUrgent: next.tone === 'danger' || next.tone === 'overdue' };
  const due = dueText(text(item.nextDueAt), nowMs);
  return deadlineView(text(item.nextDueAt), nowMs).tone === 'overdue' ? { text: '바로 해야 할 신고·통지가 있습니다', isUrgent: true } : due;
}

function incidentRow(item: Item, nowMs: number): ComplianceRowView {
  const isDone = item.status === 'CLOSED';
  const due = incidentDueText(item, nowMs);
  const aware = text(item.awareAt) ? ` · 인지 ${kstDateTime(text(item.awareAt))}` : '';
  return {
    id: text(item.incidentId),
    title: `${INCIDENT_KIND_LABELS[text(item.kind)] ?? '보안 사고'}${aware}`,
    status: incidentStatusLabel(item),
    isDone,
    detail: isDone ? '종결한 사고' : due.text,
    isUrgent: !isDone && due.isUrgent,
  };
}

function reviewRow(item: Item): ComplianceRowView {
  const isDone = text(item.completedAt) !== '';
  const findings = findingsOf(item);
  const open = findings.filter((f) => !text(f.closedAt)).length;
  return {
    id: text(item.reviewId),
    title: `${text(item.period)} 정기 점검`,
    status: isDone ? '완료' : '진행 중',
    isDone,
    detail: `이상 건 ${findings.length}건 · 열린 건 ${open}건`,
    isUrgent: false,
  };
}

/** 점검의 이상 건. 서버 판에 따라 items나 findings로 온다 */
export const findingsOf = (review: Item | null): Item[] => (arr(review?.items).length > 0 ? arr(review?.items) : arr(review?.findings));

export function rowOf(tab: ComplianceTab, item: Item, nowMs: number): ComplianceRowView {
  if (tab === 'incidents') return incidentRow(item, nowMs);
  return tab === 'access-reviews' ? reviewRow(item) : requestRow(item, nowMs);
}
