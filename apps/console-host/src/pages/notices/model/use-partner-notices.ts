// 파트너 긴급 공지 탭의 상태(SCR-068, d5 §7.16, ADR-0518): 쓰던 글, 보내기, 발송 이력.
// - 보냈는지 모르는 채 같은 글을 다시 보내면 같은 멱등 키를 쓴다. 새 키면 모든 파트너에게 메일이 두 번 갈 수 있다.
// - 보내는 중인 공지가 있는 동안만 이력을 다시 읽는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NoticeActions } from './notice-actions';
import { partnerNoticeBody, type PartnerDraft, type PartnerRow } from './notices';

/** 보내는 중인 공지의 상태를 다시 보는 간격 [가정] */
const DELIVERY_POLL_MS = 5_000;
const NEW_PARTNER: PartnerDraft = { targetKind: 'ALL', phase: 'ONGOING', title: '', body: '', channels: ['CONSOLE_POPUP'] };

/** 보내는 내용마다의 멱등 키. 보내기가 끝난 내용의 키는 버린다 */
function useContentKeys() {
  const keys = useRef(new Map<string, string>());
  return {
    keyOf(content: string): string {
      const key = keys.current.get(content) ?? crypto.randomUUID();
      keys.current.set(content, key);
      return key;
    },
    forget: (content: string) => void keys.current.delete(content),
  };
}

/** active는 이 탭이 열려 있는가 */
export function usePartnerNotices({ actions, active, onSent }: { actions: NoticeActions | null; active: boolean; onSent: () => void }) {
  const [draft, setDraft] = useState<PartnerDraft>(NEW_PARTNER);
  const [history, setHistory] = useState<PartnerRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { keyOf, forget } = useContentKeys();
  const lastRead = useRef(0);

  const loadHistory = useCallback(async () => {
    const read = (lastRead.current += 1);
    const { listOpsPartnerNotices } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsPartnerNotices({ limit: 100 });
    // 먼저 보낸 읽기의 늦은 답이 새 이력을 덮지 않게 한다
    if (read === lastRead.current) setHistory(((r.data as { items?: PartnerRow[] }).items ?? []) as PartnerRow[]);
  }, []);

  const isDelivering = history.some((n) => n.deliveryStatus === 'PENDING');
  useEffect(() => {
    if (!active || !isDelivering) return;
    // 한 번 실패하면 지금 이력을 두고 다음 번에 다시 읽는다
    const timer = setInterval(() => void loadHistory().catch(() => undefined), DELIVERY_POLL_MS);
    return () => clearInterval(timer);
  }, [active, isDelivering, loadHistory]);

  /** 보냈으면 true */
  const send = async (): Promise<boolean> => {
    if (!actions || busy) return false;
    const content = JSON.stringify(partnerNoticeBody(draft));
    setBusy(true);
    setProblem(null);
    const out = await actions.sendPartnerNotice(draft, keyOf(content));
    // 앞의 보내기가 아직 끝나지 않았다. 그쪽이 상태를 맺는다
    if (out.kind === 'busy') return false;
    setBusy(false);
    if (out.kind !== 'done') {
      if (out.kind === 'problem' || out.kind === 'invalid') setProblem(out.message);
      else if (out.kind === 'blocked') setProblem(out.reason);
      return false;
    }
    forget(content);
    setDraft(NEW_PARTNER);
    onSent();
    // 공지는 이미 접수됐다. 이력을 읽지 못해도 보내기의 실패가 아니다
    const sent = out.value as PartnerRow;
    setHistory((rows) => [sent, ...rows.filter((n) => n.noticeId !== sent.noticeId)]);
    void loadHistory().catch(() => undefined);
    return true;
  };

  return { draft, setDraft, history, loadHistory, busy, problem, send };
}
