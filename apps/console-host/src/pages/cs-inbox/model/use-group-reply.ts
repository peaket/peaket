// SCR-045 몰린 문의 묶어 답하기: 유형·회차로 찾고, 고르고, 한 글로 보낸다(ADR-0709).
// 다 보낼 때까지 같은 요청(같은 멱등 키)을 그대로 다시 보낸다. 서버가 이미 보낸 건을 가려 못 보낸 건에만 새로 보낸다.
import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListOpsUnansweredInquiriesCategory } from '@peaket/api-client/model';
import { caseListChanged, unansweredChanged, unansweredQuery } from './case-queries';
import { groupReplyProblem, isOnlyFrame, summaryOf, summaryText } from './group-reply';
import { replyIssue } from './inquiry-reply';
import { type DeskNotice, ops } from './use-case-desk';

export interface GroupFilter {
  category: ListOpsUnansweredInquiriesCategory | '';
  eventId: string;
}

interface Batch {
  key: string;
  caseIds: string[];
  body: string;
}

export function useGroupReply() {
  const client = useQueryClient();
  const [filter, setFilterValue] = useState<GroupFilter>({ category: '', eventId: '' });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [body, setBody] = useState('');
  /** 보내기를 눌러 확인을 기다리거나, 아직 다 보내지 못한 묶음 */
  const [batch, setBatch] = useState<Batch | null>(null);
  const [failedCount, setFailedCount] = useState(0);
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [isSending, setSending] = useState(false);

  const isFiltered = filter.category !== '' || filter.eventId !== '';
  const list = useQuery({
    ...unansweredQuery({ ...(filter.category ? { category: filter.category } : {}), ...(filter.eventId ? { eventId: filter.eventId } : {}) }),
    enabled: isFiltered,
    placeholderData: keepPreviousData,
  });
  const items = isFiltered ? (list.data?.items ?? []) : [];
  // 다시 읽은 목록에서 사라진 문의는 보내지 않는다
  const chosen = items.filter((i) => picked.has(i.caseId)).map((i) => i.caseId);

  const setFilter = (next: GroupFilter) => {
    setFilterValue(next);
    setPicked(new Set());
    setNotice(null);
  };
  const toggle = (caseId: string) =>
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(caseId)) next.add(caseId);
      return next;
    });
  const toggleAll = () => setPicked(new Set(chosen.length === items.length ? [] : items.map((i) => i.caseId)));

  /** 고칠 수 없는 글이라 몇 건에 보내는지 한 번 더 보인다 */
  const review = () => {
    const issue = chosen.length === 0 ? '답할 문의를 골라 주세요' : isOnlyFrame(body) ? '인사말 사이에 답을 적어 주세요' : replyIssue(body);
    setNotice(issue ? { tone: 'bad', text: issue } : null);
    if (!issue) setBatch({ key: crypto.randomUUID(), caseIds: chosen, body: body.trim() });
  };
  const giveUp = () => {
    setBatch(null);
    setFailedCount(0);
  };

  const send = async () => {
    if (!batch) return;
    setSending(true);
    setNotice(null);
    try {
      const { createOpsInquiryGroupReply } = await ops();
      const { data } = await createOpsInquiryGroupReply({ caseIds: batch.caseIds, body: batch.body }, { headers: { 'Idempotency-Key': batch.key } });
      const summary = summaryOf(data.results);
      setFailedCount(summary.failed);
      setNotice({ tone: summary.failed > 0 ? 'bad' : 'ok', text: summaryText(summary) });
      if (summary.failed === 0) {
        giveUp();
        setBody('');
        setPicked(new Set());
        await Promise.all([unansweredChanged(client), caseListChanged(client)]);
      }
    } catch (e) {
      setNotice({ tone: 'bad', text: groupReplyProblem(e) });
    } finally {
      setSending(false);
    }
  };

  return { filter, setFilter, isFiltered, list, items, chosen, toggle, toggleAll, body, setBody, batch, failedCount, notice, isSending, review, giveUp, send };
}

export type GroupReplyDesk = ReturnType<typeof useGroupReply>;
