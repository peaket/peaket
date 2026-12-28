// 보전 표시 패널(ADR-0586). target을 주면 그 기록의 표시만(주문 줄·소명 상세), 없으면 끝나지 않은 표시 모두(법정 조치의 '보전 표시' 탭)를 다룬다.
import { type ComponentType, useId, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useOpsSession } from '@/shared/api/session-query';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { useLayout } from '@/shared/lib/layout';
import { confirmRelease, holdsChanged, holdsQuery, requestRelease, setHold } from './api';
import { HoldCard } from './HoldCard';
import { HoldForm, type EventFieldSlot } from './HoldForm';
import { canSetRetentionHold, holdProblemText, type HoldDraft, type HoldTargetKind } from './model';

/** 답이 오지 않은 처리(연결 끊김·시간 초과). 5xx는 서버가 까닭을 준다 */
const isUnanswered = (e: unknown): boolean => typeof (e as { status?: unknown } | null)?.status !== 'number';

/** 관제 재인증 창(features/admin-reauth의 ReauthDialog). 같은 층의 조각이라 화면이 넘긴다 */
type ReauthDialogSlot = ComponentType<{ open: boolean; title: string; description: string; onDone: (token: string) => void; onClose: () => void }>;

export interface RetentionHoldPanelProps {
  target?: { kind: HoldTargetKind; id: string };
  title?: string;
  reauthDialog: ReauthDialogSlot;
  /** 회차를 고르는 칸(features/event-picker의 EventField). target이 없을 때 회차 전체의 기록에 거는 데 쓴다 */
  eventField?: EventFieldSlot;
}

/** 다른 기록을 보일 때는 key를 바꿔 새로 연다 */
export function RetentionHoldPanel({ target, title = '보전 표시', reauthDialog: ReauthDialog, eventField }: RetentionHoldPanelProps) {
  const phone = useLayout() === 'phone';
  const headingId = useId();
  const client = useQueryClient();
  const { result: session } = useOpsSession();
  const holds = useInfiniteQuery(holdsQuery(target));
  const [busy, setBusy] = useState(false);
  /** 건 횟수. 건 뒤에는 양식을 비워, 다음 표시에 앞의 사유와 문서 번호가 실리지 않게 한다 */
  const [setCount, setSetCount] = useState(0);
  /** 다시 인증하면 풀 표시 */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  /** 답을 받지 못한 걸기의 내용과 멱등 키 */
  const pending = useRef<{ body: string; key: string } | null>(null);
  // 처리한 뒤 다시 읽지 못하면 앞 목록을 지금 것처럼 보이지 않는다. 이어 받기만 실패했으면 받은 줄은 맞다
  const isUnknown = holds.error !== null && !holds.isFetchNextPageError;
  const items = isUnknown ? undefined : holds.data;

  const run = async (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ bad: false, text: done });
    } catch (e) {
      setMessage({ bad: true, text: isUnanswered(e) ? OUTCOME_UNKNOWN_TEXT : holdProblemText(e) });
    }
    // 503이어도 적어 두고 다시 보내는 중일 수 있어 늘 다시 읽는다
    await holdsChanged(client);
    setBusy(false);
  };
  const submit = (d: HoldDraft) =>
    void run(async () => {
      const body = JSON.stringify(d);
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
      await setHold(d, pending.current.key);
      pending.current = null;
      setSetCount((n) => n + 1);
    }, '보전 표시를 걸었습니다. 풀 때까지 지우지 않습니다');

  // 세션을 못 읽으면 역할이 빈 채라 단추가 보이지 않는다
  const me = session?.kind === 'session' ? session.session : null;
  const viewer = { accountId: me?.adminAccountId ?? '', role: me?.role ?? '', phone };
  return (
    <section aria-labelledby={headingId} aria-busy={busy || holds.isFetching} className="col" style={{ gap: 12 }}>
      <h3 className="t-sm fw-b" id={headingId}>
        {title}
      </h3>
      <p className="t-sm muted">분쟁이나 수사가 끝날 때까지 보관 기한이 지나도 지우지 않습니다. 푸는 것은 두 사람이 합니다.</p>
      {holds.isPending ? <p className="t-sm muted">불러오는 중…</p> : null}
      {holds.error ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <p className="t-sm" role="alert">
            {isUnknown ? '보전 표시가 있는지 확인하지 못했습니다.' : '다음 표시를 불러오지 못했습니다.'} {holdProblemText(holds.error)}
          </p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void (isUnknown ? holds.refetch() : holds.fetchNextPage())}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {items?.length === 0 ? <p className="t-sm">걸린 표시가 없습니다. 보관 기한이 지나면 지웁니다.</p> : null}
      {items?.map((h) => (
        <HoldCard
          key={`${h.holdId}|${h.status}`}
          hold={h}
          viewer={viewer}
          busy={busy}
          onRequest={(note) => void run(() => requestRelease(h.holdId, note), '풀기를 요청했습니다. 다른 사람이 확인할 때까지 표시는 그대로입니다')}
          onConfirm={() => setConfirming(h.holdId)}
        />
      ))}
      {items && holds.hasNextPage && !holds.isFetchNextPageError ? (
        <button className="btn btn-outline" type="button" disabled={busy || holds.isFetchingNextPage} onClick={() => void holds.fetchNextPage()}>
          더 보기
        </button>
      ) : null}
      {message ? (
        <p className="t-sm" role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </p>
      ) : null}
      {items && canSetRetentionHold(viewer) && (!target || items.length === 0) ? <HoldForm key={setCount} {...(target ? { target } : {})} {...(eventField ? { eventField } : {})} busy={busy} onSubmit={submit} /> : null}
      <ReauthDialog
        open={confirming !== null}
        title="보전 표시 풀기"
        description="풀면 보관 기한이 지난 기록은 다음 정비 때 지워지고 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={(token) => {
          const holdId = confirming;
          setConfirming(null);
          if (holdId) void run(() => confirmRelease(holdId, token), '보전 표시를 풀었습니다');
        }}
        onClose={() => setConfirming(null)}
      />
    </section>
  );
}
