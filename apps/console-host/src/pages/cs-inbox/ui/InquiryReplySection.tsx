// SCR-045 문의 답변의 입력과 전송. 실패하면 쓰던 글을 남긴다.
import { useRef, useState } from 'react';
import { replyIssue, replyProblem, type InquiryReplyKind, type ReplyAvailability } from '../model/inquiry-reply';
import type { CaseView } from '../model/live';
import { type CaseDesk, ops } from '../model/use-case-desk';
import { InquiryReplyForm } from './InquiryReplyForm';

export function InquiryReplySection({ c, availability, desk }: { c: CaseView; availability: ReplyAvailability; desk: CaseDesk }) {
  const { setNotice, loadDetail, loadList } = desk;
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  /** 같은 글을 다시 보낼 때 같은 멱등 키를 쓴다(응답을 못 받은 답변이 두 번 가지 않게) */
  const replyKey = useRef<{ of: string; key: string } | null>(null);

  const sendReply = async (kind: InquiryReplyKind) => {
    if (replyBusy) return;
    const issue = replyIssue(reply);
    setReplyError(issue);
    if (issue) return;
    const body = reply.trim();
    const of = `${c.caseId}|${kind}|${body}`;
    if (replyKey.current?.of !== of) replyKey.current = { of, key: crypto.randomUUID() };
    setReplyBusy(true);
    setNotice(null);
    try {
      const { createOpsCaseReply } = await ops();
      await createOpsCaseReply(c.caseId, { kind, body }, { headers: { 'Idempotency-Key': replyKey.current.key } });
      replyKey.current = null;
      setReply('');
      await loadDetail();
      setNotice({ tone: 'ok', text: kind === 'ANSWER' ? '답변을 보냈습니다. 팬에게 알림이 갑니다' : '진행 경과를 남겼습니다. 팬에게 알림이 갑니다' });
      await loadList();
    } catch (e) {
      const p = replyProblem(e);
      setReplyError(p.text);
      if (p.reload) await loadDetail();
    } finally {
      setReplyBusy(false);
    }
  };

  return <InquiryReplyForm availability={availability} body={reply} busy={replyBusy} error={replyError} onBody={setReply} onSend={(kind) => void sendReply(kind)} />;
}
