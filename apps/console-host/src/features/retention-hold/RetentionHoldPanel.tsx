// 보전 표시 패널(ADR-0586). target을 주면 그 기록의 표시만(주문 줄·소명 상세), 없으면 끝나지 않은 표시 모두(법정 조치의 '보전 표시' 탭)를 다룬다.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLayout } from '@/shared/lib/layout';
import { confirmRelease, listHolds, readMe, requestRelease, setHold } from './api';
import { HoldCard } from './HoldCard';
import { HoldForm } from './HoldForm';
import { canSetRetentionHold, holdProblemText, type HoldDraft, type HoldTargetKind, type RetentionHoldView } from './model';

type Load = { kind: 'loading' } | { kind: 'error'; text: string } | { kind: 'ready'; items: RetentionHoldView[]; nextCursor: string | null };

export function RetentionHoldPanel({ target, title = '보전 표시' }: { target?: { kind: HoldTargetKind; id: string }; title?: string }) {
  const phone = useLayout() === 'phone';
  const headingId = useId();
  const [me, setMe] = useState({ accountId: '', role: '' });
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  /** 답을 받지 못한 걸기의 내용과 멱등 키 */
  const pending = useRef<{ body: string; key: string } | null>(null);
  /** 늦게 온 옛 응답이 새 목록을 덮지 않게 한다 */
  const turn = useRef(0);
  const kind = target?.kind;
  const id = target?.id;

  const reload = useCallback(
    async (cursor?: string) => {
      const mine = ++turn.current;
      try {
        const page = await listHolds({ ...(kind && id ? { targetKind: kind, targetId: id } : {}), ...(cursor ? { cursor } : {}) });
        if (mine !== turn.current) return;
        setLoad((prev) => ({ kind: 'ready', nextCursor: page.nextCursor, items: cursor && prev.kind === 'ready' ? [...prev.items, ...page.items] : page.items }));
      } catch (e) {
        if (mine === turn.current) setLoad({ kind: 'error', text: holdProblemText(e) });
      }
    },
    [kind, id],
  );
  useEffect(() => {
    setLoad({ kind: 'loading' });
    setMessage(null);
    void reload();
    return () => {
      turn.current += 1;
    };
  }, [reload]);
  useEffect(() => {
    let alive = true;
    // 세션을 못 읽으면 역할이 빈 채라 단추가 보이지 않는다
    void readMe().then((v) => alive && setMe(v), () => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const run = async (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ bad: false, text: done });
    } catch (e) {
      setMessage({ bad: true, text: holdProblemText(e) });
    }
    // 503이어도 적어 두고 다시 보내는 중일 수 있어 늘 다시 읽는다
    await reload();
    setBusy(false);
  };
  const submit = (d: HoldDraft) =>
    void run(async () => {
      const body = JSON.stringify(d);
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
      await setHold(d, pending.current.key);
      pending.current = null;
    }, '보전 표시를 걸었습니다. 풀 때까지 지우지 않습니다');

  const viewer = { ...me, phone };
  const items = load.kind === 'ready' ? load.items : [];
  return (
    <section aria-labelledby={headingId} aria-busy={busy || load.kind === 'loading'} className="col" style={{ gap: 12 }}>
      <h3 className="t-sm fw-b" id={headingId}>
        {title}
      </h3>
      <p className="t-sm muted">분쟁이나 수사가 끝날 때까지 보관 기한이 지나도 지우지 않습니다. 푸는 것은 두 사람이 합니다.</p>
      {load.kind === 'loading' ? <p className="t-sm muted">불러오는 중…</p> : null}
      {load.kind === 'error' ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <p className="t-sm" role="alert">
            보전 표시가 있는지 확인하지 못했습니다. {load.text}
          </p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void reload()}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {load.kind === 'ready' && items.length === 0 ? <p className="t-sm">걸린 표시가 없습니다. 보관 기한이 지나면 지웁니다.</p> : null}
      {items.map((h) => (
        <HoldCard
          key={`${h.holdId}|${h.status}`}
          hold={h}
          viewer={viewer}
          busy={busy}
          onRequest={(note) => void run(() => requestRelease(h.holdId, note), '풀기를 요청했습니다. 다른 사람이 확인할 때까지 표시는 그대로입니다')}
          onConfirm={() => void run(() => confirmRelease(h.holdId), '보전 표시를 풀었습니다')}
        />
      ))}
      {load.kind === 'ready' && load.nextCursor ? (
        <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reload(load.nextCursor ?? undefined)}>
          더 보기
        </button>
      ) : null}
      {message ? (
        <p className="t-sm" role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </p>
      ) : null}
      {load.kind === 'ready' && canSetRetentionHold(viewer) && (!target || items.length === 0) ? <HoldForm {...(target ? { target } : {})} busy={busy} onSubmit={submit} /> : null}
    </section>
  );
}
