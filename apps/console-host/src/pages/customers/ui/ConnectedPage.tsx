// SCR-066 실제 경로: ops-svc 팬 조회 API에 연결한 화면(F-06-5, d5 §7.14).
// 찾기(주문번호·예매번호·회원 코드) → 계정 요약(가린 값) → 탭 다섯 → [열람] 사유 대화상자.
// 이름·전화·이메일 원문은 이 화면의 메모리에만 두고 브라우저 저장소에 쓰지 않는다. 서버 글은 글자 노드로만 그린다.
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { ensureConsoleApi } from '@/shared/api';
import { Overlay } from '@/shared/ui/Overlay';
import {
  caseKindLabel,
  caseStatusLabel,
  directionLabel,
  dueStateLabel,
  fieldLabel,
  kstClock,
  kstDateTime,
  statusBadge,
  statusLabel,
  tabsFor,
  unmaskPlan,
  wonText,
  type FanCase,
  type FanDetail,
  type FanOrder,
  type FanQueueEntry,
  type FanTab,
  type FanTicket,
  type FanTransfer,
  type OpsRole,
  type UnmaskField,
} from '../model/fans';
import { loadCases, loadFan, loadOrders, loadQueueEntries, loadTickets, loadTransfers, revealFan, searchFan } from '../model/fans-api';
import { revealStateOf } from '../model/reveal';
import { AccountRevealButton, RetentionNotice } from './AccountReveal';

const TITLE = '팬 조회';
const ops = () => import('@peaket/api-client/endpoints/ops');

type DetailLoad = { kind: 'none' } | { kind: 'loading' } | { kind: 'ready'; detail: FanDetail } | { kind: 'not-found' } | { kind: 'forbidden' } | { kind: 'config' } | { kind: 'error'; message: string };
type ListState<T> = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; items: T[]; nextCursor: string | null } | { kind: 'error'; message: string };
type RevealTarget = { kind: 'account' } | { kind: 'order'; orderId: string };
interface RevealDialog {
  target: RevealTarget;
  fields: UnmaskField[];
  reason: string;
  error: string | null;
  busy: boolean;
}
interface Revealed {
  name: string | null;
  phone: string | null;
  email: string | null;
  reason: string;
  unmaskedAt: string;
}

const providerLabel = (p: string): string => ({ KAKAO: '카카오', NAVER: '네이버', GOOGLE: '구글' })[p] ?? p;
const EMPTY: Record<FanTab, string> = {
  orders: '주문이 없습니다',
  tickets: '티켓이 없습니다',
  transfers: '양도 요청이 없습니다',
  queue: '대기 참여 기록이 없습니다',
  cases: '문의·건이 없습니다',
};

/** 화면 값이 없으면 '—'를 보인다(서버가 가린 값과 없는 값을 섞지 않는다) */
const shown = (value: string | null | undefined): string => (value === null || value === undefined || value === '' ? '—' : value);

const pageFailure = <T,>(r: { kind: 'problem'; status: number; message: string } | { kind: 'config' }, set: (s: ListState<T>) => void): void => {
  if (r.kind === 'config') return;
  set({ kind: 'error', message: r.status === 403 ? '이 목록을 볼 권한이 없습니다' : r.message });
};

export function ConnectedPage() {
  const { accountId = '' } = useParams<{ accountId: string }>();
  const navigate = useNavigate();
  const [config, setConfig] = useState(true);
  const [role, setRole] = useState<OpsRole>('');
  const [detail, setDetail] = useState<DetailLoad>({ kind: 'none' });
  const [tab, setTab] = useState<FanTab>('cases');
  const [orders, setOrders] = useState<ListState<FanOrder>>({ kind: 'idle' });
  const [tickets, setTickets] = useState<ListState<FanTicket>>({ kind: 'idle' });
  const [transfers, setTransfers] = useState<ListState<FanTransfer>>({ kind: 'idle' });
  const [queue, setQueue] = useState<ListState<FanQueueEntry>>({ kind: 'idle' });
  const [cases, setCases] = useState<ListState<FanCase>>({ kind: 'idle' });
  const [query, setQuery] = useState('');
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [orderRevealed, setOrderRevealed] = useState<Record<string, Revealed>>({});
  const [dialog, setDialog] = useState<RevealDialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 이 계정의 열람이 410(보존 끝)을 받았다. 요약 응답이 살아 보여도 [열람]을 막는다(화면 메모리에만 둔다)
  const [revealGone, setRevealGone] = useState(false);

  useEffect(() => {
    if (!ensureConsoleApi()) {
      setConfig(false);
      return;
    }
    void (async () => {
      try {
        const { getMyOpsAuthSession } = await ops();
        const raw = (await getMyOpsAuthSession()).data as Record<string, unknown>;
        if (typeof raw.role === 'string') setRole(raw.role);
      } catch {
        setRole('');
      }
    })();
  }, []);

  useEffect(() => {
    if (!ensureConsoleApi()) {
      setConfig(false);
      return;
    }
    if (!accountId) {
      setDetail({ kind: 'none' });
      return;
    }
    setDetail({ kind: 'loading' });
    setRevealed(null);
    setOrderRevealed({});
    setRevealGone(false);
    setNotice(null);
    setOrders({ kind: 'idle' });
    setTickets({ kind: 'idle' });
    setTransfers({ kind: 'idle' });
    setQueue({ kind: 'idle' });
    setCases({ kind: 'idle' });
    setTab(role === 'operator' || role === 'commander' ? 'cases' : 'orders');
    void (async () => {
      const r = await loadFan(accountId);
      if (r.kind === 'done') setDetail({ kind: 'ready', detail: r.value });
      else if (r.kind === 'config') setDetail({ kind: 'config' });
      else if (r.status === 404) setDetail({ kind: 'not-found' });
      else if (r.status === 403) setDetail({ kind: 'forbidden' });
      else setDetail({ kind: 'error', message: r.message });
    })();
  }, [accountId]);

  const fetchOrders = useCallback(async (id: string, cursor?: string) => {
    if (!cursor) setOrders({ kind: 'loading' });
    const r = await loadOrders(id, cursor);
    if (r.kind === 'done') setOrders((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...r.value.items], nextCursor: r.value.nextCursor } : { kind: 'ready', ...r.value }));
    else pageFailure(r, setOrders);
  }, []);

  const fetchTickets = useCallback(async (id: string, cursor?: string) => {
    if (!cursor) setTickets({ kind: 'loading' });
    const r = await loadTickets(id, cursor);
    if (r.kind === 'done') setTickets((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...r.value.items], nextCursor: r.value.nextCursor } : { kind: 'ready', ...r.value }));
    else pageFailure(r, setTickets);
  }, []);

  const fetchTransfers = useCallback(async (id: string, cursor?: string) => {
    if (!cursor) setTransfers({ kind: 'loading' });
    const r = await loadTransfers(id, cursor);
    if (r.kind === 'done') setTransfers((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...r.value.items], nextCursor: r.value.nextCursor } : { kind: 'ready', ...r.value }));
    else pageFailure(r, setTransfers);
  }, []);

  const fetchQueue = useCallback(async (id: string, caseId: string, cursor?: string) => {
    if (!cursor) setQueue({ kind: 'loading' });
    const r = await loadQueueEntries(id, caseId, cursor);
    if (r.kind === 'done') setQueue((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...r.value.items], nextCursor: r.value.nextCursor } : { kind: 'ready', ...r.value }));
    else pageFailure(r, setQueue);
  }, []);

  const fetchCases = useCallback(async (id: string, cursor?: string) => {
    if (!cursor) setCases({ kind: 'loading' });
    const r = await loadCases(id, cursor);
    if (r.kind === 'done') setCases((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...r.value.items], nextCursor: r.value.nextCursor } : { kind: 'ready', ...r.value }));
    else pageFailure(r, setCases);
  }, []);

  // 탭을 처음 열 때 한 번만 부른다. 같은 탭을 다시 눌러도 커서를 잃지 않는다
  useEffect(() => {
    if (detail.kind !== 'ready' || !accountId) return;
    const info = tabsFor(detail.detail, role).find((t) => t.key === tab);
    if (!info?.enabled) return;
    if (tab === 'orders' && orders.kind === 'idle') void fetchOrders(accountId);
    if (tab === 'tickets' && tickets.kind === 'idle') void fetchTickets(accountId);
    if (tab === 'transfers' && transfers.kind === 'idle') void fetchTransfers(accountId);
    if (tab === 'queue' && queue.kind === 'idle' && detail.detail.selfRequestCaseIds[0]) void fetchQueue(accountId, detail.detail.selfRequestCaseIds[0]);
    if (tab === 'cases' && cases.kind === 'idle') void fetchCases(accountId);
  }, [tab, detail, role, accountId, orders.kind, tickets.kind, transfers.kind, queue.kind, cases.kind, fetchOrders, fetchTickets, fetchTransfers, fetchQueue, fetchCases]);

  // 역할을 늦게 알았거나(깊은 주소) 권한이 바뀌어 지금 탭을 볼 수 없으면 볼 수 있는 첫 탭으로 옮긴다
  useEffect(() => {
    if (detail.kind !== 'ready') return;
    const tabs = tabsFor(detail.detail, role);
    if (tabs.find((t) => t.key === tab)?.enabled) return;
    const fallback = tabs.find((t) => t.enabled);
    if (fallback) setTab(fallback.key);
  }, [detail, role, tab]);

  const submitSearch = async (e: FormEvent) => {
    e.preventDefault();
    setSearchNote(null);
    setNotice(null);
    if (query.trim().length === 0) {
      setNotice('주문번호·예매번호·회원 코드를 입력해 주세요');
      return;
    }
    setSearching(true);
    try {
      const r = await searchFan(query);
      if (r.kind === 'config') {
        setConfig(false);
        return;
      }
      if (r.kind === 'done') {
        setSearchNote(`${r.via}로 계정 1개를 찾았습니다`);
        setQuery('');
        // 병합된 흡수 계정이면 대표 계정으로 연다(계약 OpsFanSummary.mergedIntoAccountId)
        navigate(`/customers/${r.value.mergedIntoAccountId ?? r.value.accountId}`);
        return;
      }
      if (r.kind === 'not-found') {
        setDetail({ kind: 'not-found' });
        return;
      }
      if (r.status === 403) setDetail({ kind: 'forbidden' });
      else setNotice(r.message);
    } finally {
      setSearching(false);
    }
  };

  const openAccountReveal = () => {
    if (detail.kind !== 'ready') return;
    const fields: UnmaskField[] = [];
    if (detail.detail.nameMasked) fields.push('NAME');
    if (detail.detail.phoneMasked) fields.push('PHONE');
    if (detail.detail.emailMasked) fields.push('EMAIL');
    setDialog({ target: { kind: 'account' }, fields, reason: '', error: null, busy: false });
  };

  const submitReveal = async () => {
    if (!dialog || detail.kind !== 'ready') return;
    const plan = unmaskPlan({ fields: dialog.fields, reason: dialog.reason, ...(dialog.target.kind === 'order' ? { orderId: dialog.target.orderId } : {}) });
    if (!plan.ok) {
      setDialog({ ...dialog, error: plan.message });
      return;
    }
    setDialog({ ...dialog, busy: true, error: null });
    const r = await revealFan(detail.detail.accountId, plan.body);
    if (r.kind === 'done') {
      if (dialog.target.kind === 'account') setRevealed(r.value);
      else setOrderRevealed((prev) => ({ ...prev, [dialog.target.kind === 'order' ? dialog.target.orderId : '']: r.value }));
      setDialog(null);
      return;
    }
    if (r.kind === 'config') {
      setConfig(false);
      return;
    }
    // 보존 끝(410 retention-ended): 대화상자에 그 글을 보이고 요약 [열람]도 막는다. 주문 줄 [열람]은 그대로다
    if (r.status === 410) setRevealGone(true);
    setDialog({ ...dialog, busy: false, error: r.message });
  };

  if (!config) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 팬 조회를 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">분쟁·예외 환불·양도 회수를 판단하려고 팬 계정의 이력을 봅니다. 이름·연락처는 가려서 보이고, 사유를 남긴 뒤에만 엽니다.</p>
        </div>
        {accountId ? (
          <button className="btn btn-outline" type="button" onClick={() => navigate('/customers')}>
            다른 계정 찾기
          </button>
        ) : null}
      </div>

      <form className="widget" role="search" aria-label="팬 계정 찾기" onSubmit={(e) => void submitSearch(e)}>
        <div className="widget-body" style={{ padding: 16 }}>
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <div className="field" style={{ width: 520, maxWidth: '100%' }}>
              <label className="label" htmlFor="fan-q">
                주문번호·예매번호·회원 코드
              </label>
              <div className="input-group">
                <i className="ic ic-search" aria-hidden="true" />
                <input id="fan-q" type="search" value={query} autoComplete="off" aria-describedby="fan-q-h" onChange={(e) => setQuery(e.target.value)} />
              </div>
              <span className="hint" id="fan-q-h">
                이름·전화번호로는 찾지 않습니다. 회원 코드 모양(예 PK7-42Q9)이 아니면 주문번호 다음 예매번호로 확인합니다
              </span>
            </div>
            <button className="btn btn-primary" type="submit" style={{ height: 48, marginTop: 25 }} disabled={searching}>
              {searching ? '찾는 중…' : '찾기'}
            </button>
          </div>
          {searchNote ? (
            <p className="t-sm muted" role="status">
              {searchNote}
            </p>
          ) : null}
          {notice ? (
            <p className="banner banner-danger" role="alert">
              {notice}
            </p>
          ) : null}
        </div>
      </form>

      {detail.kind === 'not-found' ? (
        <section className="widget" aria-labelledby="h-none">
          <div className="state" role="status">
            <span className="state-icon">
              <i className="ic ic-search" aria-hidden="true" />
            </span>
            <h2 className="t-lg" id="h-none">
              찾는 계정이 없습니다
            </h2>
            <p className="t-sm muted">주문번호·예매번호·회원 코드를 다시 확인해 주세요. 이름·전화번호로는 찾지 않습니다.</p>
          </div>
        </section>
      ) : null}

      {detail.kind === 'forbidden' ? (
        <section className="widget" role="status">
          <div className="state">
            <span className="state-icon">
              <i className="ic ic-lock" aria-hidden="true" />
            </span>
            <h2 className="t-lg">팬 조회를 볼 권한이 없습니다</h2>
            <p className="t-sm muted">CS 담당자와 operator·commander가 씁니다. 셸 메뉴에도 이 화면이 없습니다.</p>
            <Link to="/dashboard" className="btn btn-outline">
              대시보드로
            </Link>
          </div>
        </section>
      ) : null}

      {detail.kind === 'loading' ? (
        <section className="widget" role="status">
          <p className="t-sm muted" style={{ padding: 16 }}>
            계정을 불러오는 중…
          </p>
        </section>
      ) : null}

      {detail.kind === 'error' ? (
        <section className="widget" role="alert">
          <p className="t-sm">{detail.message}</p>
          <button className="btn btn-outline" type="button" onClick={() => navigate(0)}>
            다시 불러오기
          </button>
        </section>
      ) : null}

      {detail.kind === 'ready' ? (
        <DetailBody
          d={detail.detail}
          role={role}
          tab={tab}
          setTab={setTab}
          orders={orders}
          tickets={tickets}
          transfers={transfers}
          queue={queue}
          cases={cases}
          revealed={revealed}
          revealGone={revealGone}
          orderRevealed={orderRevealed}
          onRevealAccount={openAccountReveal}
          onRevealOrder={(orderId) => setDialog({ target: { kind: 'order', orderId }, fields: ['NAME', 'PHONE'], reason: '', error: null, busy: false })}
          more={{
            orders: () => (orders.kind === 'ready' && orders.nextCursor ? void fetchOrders(detail.detail.accountId, orders.nextCursor) : undefined),
            tickets: () => (tickets.kind === 'ready' && tickets.nextCursor ? void fetchTickets(detail.detail.accountId, tickets.nextCursor) : undefined),
            transfers: () => (transfers.kind === 'ready' && transfers.nextCursor ? void fetchTransfers(detail.detail.accountId, transfers.nextCursor) : undefined),
            queue: () => (queue.kind === 'ready' && queue.nextCursor && detail.detail.selfRequestCaseIds[0] ? void fetchQueue(detail.detail.accountId, detail.detail.selfRequestCaseIds[0], queue.nextCursor) : undefined),
            cases: () => (cases.kind === 'ready' && cases.nextCursor ? void fetchCases(detail.detail.accountId, cases.nextCursor) : undefined),
          }}
          retry={{
            orders: () => void fetchOrders(detail.detail.accountId),
            tickets: () => void fetchTickets(detail.detail.accountId),
            transfers: () => void fetchTransfers(detail.detail.accountId),
            queue: () => (detail.detail.selfRequestCaseIds[0] ? void fetchQueue(detail.detail.accountId, detail.detail.selfRequestCaseIds[0]) : undefined),
            cases: () => void fetchCases(detail.detail.accountId),
          }}
        />
      ) : null}

      {dialog ? (
        <Overlay onClose={() => (dialog.busy ? undefined : setDialog(null))}>
          <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="reveal-h" style={{ maxWidth: 520 }}>
            <h2 className="dialog-title" id="reveal-h">
              가린 값 열람
            </h2>
            <p className="t-sm muted">
              {dialog.target.kind === 'order' ? '이 주문에 저장된 예매자 이름·휴대폰 번호를 엽니다.' : '계정에 저장된 이름·휴대폰 번호·이메일을 엽니다.'} 열람한 사실과 사유는 접속기록에 남습니다.
            </p>
            <div className="col" style={{ gap: 8 }}>
              {(['NAME', 'PHONE', 'EMAIL'] as const).map((f) => {
                const allowed = dialog.target.kind === 'account' || f !== 'EMAIL';
                return (
                  <label key={f} className="row" style={{ gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={dialog.fields.includes(f)}
                      disabled={!allowed}
                      onChange={(e) => setDialog({ ...dialog, fields: e.target.checked ? [...dialog.fields, f] : dialog.fields.filter((x) => x !== f) })}
                    />
                    <span>{fieldLabel(f)}</span>
                    {!allowed ? <span className="t-xs muted">주문에는 이메일이 없습니다</span> : null}
                  </label>
                );
              })}
            </div>
            <label className="field">
              <span className="field-label">열람 사유(5~500자, 개인정보를 적지 않습니다)</span>
              <textarea className="input" rows={3} value={dialog.reason} maxLength={500} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} autoFocus />
            </label>
            {dialog.error ? (
              <p className="t-sm" role="alert">
                {dialog.error}
              </p>
            ) : null}
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" onClick={() => setDialog(null)} disabled={dialog.busy}>
                취소
              </button>
              <button className="btn btn-primary" type="button" onClick={() => void submitReveal()} disabled={dialog.busy}>
                {dialog.busy ? '여는 중…' : '사유를 남기고 열기'}
              </button>
            </div>
          </section>
        </Overlay>
      ) : null}
    </>
  );
}

function DetailBody(p: {
  d: FanDetail;
  role: OpsRole;
  tab: FanTab;
  setTab: (t: FanTab) => void;
  orders: ListState<FanOrder>;
  tickets: ListState<FanTicket>;
  transfers: ListState<FanTransfer>;
  queue: ListState<FanQueueEntry>;
  cases: ListState<FanCase>;
  revealed: Revealed | null;
  revealGone: boolean;
  orderRevealed: Record<string, Revealed>;
  onRevealAccount: () => void;
  onRevealOrder: (orderId: string) => void;
  more: Record<FanTab, () => void>;
  retry: Record<FanTab, () => void>;
}) {
  const { d } = p;
  const tabs = tabsFor(d, p.role);
  const revealState = revealStateOf(d, p.revealGone);
  return (
    <div className="col" style={{ gap: 16 }}>
      {p.revealed ? (
        <section className="widget" aria-labelledby="h-log">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-log">
              열람 기록
            </h2>
            <span className="badge badge-outline">
              <i className="ic ic-shield" aria-hidden="true" />
              접속기록 점검 대상
            </span>
          </div>
          <div className="widget-body" aria-live="polite">
            <p className="row wrap" style={{ gap: '6px 12px' }}>
              <i className="ic ic-eye ic-16" aria-hidden="true" />
              <strong className="t-sm fw-b">
                열람 사유: {p.revealed.reason} · {kstClock(p.revealed.unmaskedAt)} KST
              </strong>
              <span className="t-sm muted">이름·휴대폰 번호·이메일은 사유를 남긴 열람에만 보입니다</span>
            </p>
          </div>
        </section>
      ) : null}

      <RetentionNotice state={revealState} />

      {d.bookingRestriction ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            <span className="banner-title">예매 제한이 걸려 있습니다</span>
            사유 {d.bookingRestriction.reasonCode} · {kstDateTime(d.bookingRestriction.startsAt)} ~ {kstDateTime(d.bookingRestriction.endsAt)} · 소명 기한 {kstDateTime(d.bookingRestriction.appealDueAt)}
          </div>
        </div>
      ) : null}

      <section className="widget" aria-labelledby="h-acct">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-acct">
            계정 요약
          </h2>
          <AccountRevealButton state={revealState} onReveal={p.onRevealAccount} />
        </div>
        <div className="widget-body" style={{ padding: 16 }}>
          {/* 태블릿(768~1279)에서는 요약 항목을 2열로 둔다(GAT-340, app/styles.css .cs-fan-summary) */}
          <dl className="grid-12 cs-fan-summary" data-cs-two-col style={{ rowGap: 16, alignItems: 'start' }}>
            <div className="col span-3" style={{ gap: 4 }}>
              <dt className="eyebrow">닉네임</dt>
              <dd className="t-md fw-b">{shown(d.nickname)}</dd>
            </div>
            <div className="col span-3" style={{ gap: 4 }}>
              <dt className="eyebrow">회원 코드</dt>
              <dd className="mono t-md">{shown(d.memberCode)}</dd>
            </div>
            <div className="col span-3" style={{ gap: 4 }}>
              <dt className="eyebrow">상태</dt>
              <dd>
                <span className={statusBadge(d.status)}>{statusLabel(d.status)}</span>
              </dd>
            </div>
            <div className="col span-3" style={{ gap: 4 }}>
              <dt className="eyebrow">본인확인</dt>
              <dd className="t-sm">{d.identityVerifiedAt ? kstDateTime(d.identityVerifiedAt) : '미완료'}</dd>
            </div>
            <div className="col span-4" style={{ gap: 4 }}>
              <dt className="eyebrow">이름</dt>
              <dd className="t-md">{p.revealed?.name ?? shown(d.nameMasked)}</dd>
            </div>
            <div className="col span-4" style={{ gap: 4 }}>
              <dt className="eyebrow">휴대폰 번호</dt>
              <dd className="t-md">{p.revealed?.phone ?? shown(d.phoneMasked)}</dd>
            </div>
            <div className="col span-4" style={{ gap: 4 }}>
              <dt className="eyebrow">이메일</dt>
              <dd className="t-md">{p.revealed?.email ?? shown(d.emailMasked)}</dd>
            </div>
            <div className="col span-6" style={{ gap: 4 }}>
              <dt className="eyebrow">로그인 수단</dt>
              <dd className="t-sm">{d.loginProviders.length === 0 ? '없음' : d.loginProviders.map(providerLabel).join(' · ')}</dd>
            </div>
            <div className="col span-6" style={{ gap: 4 }}>
              <dt className="eyebrow">병합 이력</dt>
              <dd className="t-sm">{d.mergeHistory.length === 0 ? '없음' : d.mergeHistory.map((m) => `${m.absorbedAccountId} (${kstDateTime(m.mergedAt)})`).join(' · ')}</dd>
            </div>
            <div className="col span-12" style={{ gap: 4 }}>
              <dt className="eyebrow">본인 확인을 요청한 문의·건</dt>
              <dd className="row wrap" style={{ gap: 6 }}>
                {d.selfRequestCaseIds.length === 0 ? (
                  <span className="t-sm muted">없음. [대기 참여] 탭은 열리지 않습니다.</span>
                ) : (
                  d.selfRequestCaseIds.map((id) => (
                    <span key={id} className="badge badge-outline mono t-xs">
                      {id}
                    </span>
                  ))
                )}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="widget" aria-labelledby="h-tabs">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-tabs">
            계정 이력
          </h2>
        </div>
        <div className="row wrap" role="tablist" aria-label="팬 계정 이력" style={{ gap: 4, padding: '0 16px 12px' }}>
          {tabs.map((t) => (
            <button
              key={t.key}
              className={t.key === p.tab ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
              type="button"
              role="tab"
              aria-selected={t.key === p.tab}
              disabled={!t.enabled}
              title={t.reason ?? undefined}
              onClick={() => p.setTab(t.key)}
            >
              {t.label}
              {!t.enabled ? <span className="sr-only"> (비활성: {t.reason})</span> : null}
            </button>
          ))}
        </div>
        <div className="widget-body" style={{ gap: 10 }}>
          {(() => {
            const info = tabs.find((t) => t.key === p.tab);
            if (!info?.enabled) return <p className="t-sm muted">{info?.reason ?? '볼 수 없는 탭입니다'}</p>;
            if (p.tab === 'orders') return <OrdersTable state={p.orders} orderRevealed={p.orderRevealed} onReveal={p.onRevealOrder} onMore={p.more.orders} onRetry={p.retry.orders} />;
            if (p.tab === 'tickets') return <TicketsTable state={p.tickets} onMore={p.more.tickets} onRetry={p.retry.tickets} />;
            if (p.tab === 'transfers') return <TransfersTable state={p.transfers} onMore={p.more.transfers} onRetry={p.retry.transfers} />;
            if (p.tab === 'queue') return <QueueTable state={p.queue} onMore={p.more.queue} onRetry={p.retry.queue} />;
            return <CasesTable state={p.cases} onMore={p.more.cases} onRetry={p.retry.cases} />;
          })()}
        </div>
      </section>
    </div>
  );
}

function LoadNote({ state }: { state: ListState<unknown> }) {
  if (state.kind === 'loading') return <p className="t-sm muted">불러오는 중…</p>;
  if (state.kind === 'error')
    return (
      <p className="t-sm" role="alert">
        {state.message}
      </p>
    );
  return null;
}

function More({ state, onMore, onRetry }: { state: ListState<unknown>; onMore: () => void; onRetry: () => void }) {
  return (
    <>
      {state.kind === 'ready' && state.nextCursor ? (
        <button className="btn btn-outline" type="button" onClick={onMore}>
          더 보기
        </button>
      ) : null}
      {state.kind === 'error' ? (
        <button className="btn btn-outline" type="button" onClick={onRetry}>
          다시 불러오기
        </button>
      ) : null}
    </>
  );
}

function OrdersTable({ state, orderRevealed, onReveal, onMore, onRetry }: { state: ListState<FanOrder>; orderRevealed: Record<string, Revealed>; onReveal: (orderId: string) => void; onMore: () => void; onRetry: () => void }) {
  const [holdFor, setHoldFor] = useState<FanOrder | null>(null);
  return (
    <>
      <LoadNote state={state} />
      {state.kind === 'ready' && state.items.length === 0 ? <p className="t-sm muted">{EMPTY.orders}</p> : null}
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 주문 원장. 최신 주문이 위에 옵니다</caption>
            <thead>
              <tr>
                <th scope="col">주문번호</th>
                <th scope="col">예매번호</th>
                <th scope="col">공연·상품</th>
                <th scope="col">상태</th>
                <th scope="col">금액</th>
                <th scope="col">예매자</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {state.items.map((o) => {
                const rev = orderRevealed[o.orderId];
                return (
                  <tr key={o.orderId}>
                    <td className="mono t-xs">{shown(o.orderNo)}</td>
                    <td className="mono t-xs">{shown(o.reservationNo)}</td>
                    <td>{shown(o.title)}</td>
                    <td className="t-xs">{o.status}</td>
                    <td className="t-xs">{wonText(o.amount)}</td>
                    <td className="t-xs">
                      {rev?.name ?? shown(o.buyerNameMasked)} · {rev?.phone ?? shown(o.buyerPhoneMasked)}
                    </td>
                    <td>
                      <button className="btn btn-outline btn-sm" type="button" onClick={() => onReveal(o.orderId)}>
                        열람
                      </button>
                      <button className="btn btn-outline btn-sm" type="button" aria-expanded={holdFor?.orderId === o.orderId} onClick={() => setHoldFor(holdFor?.orderId === o.orderId ? null : o)}>
                        보전
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {holdFor ? <RetentionHoldPanel key={holdFor.orderId} target={{ kind: holdFor.kind === 'MERCH' ? 'MERCH_ORDER' : 'ORDER', id: holdFor.orderId }} title={`보전 표시: 주문 ${holdFor.orderNo || holdFor.orderId}`} /> : null}
      <More state={state} onMore={onMore} onRetry={onRetry} />
    </>
  );
}

function TicketsTable({ state, onMore, onRetry }: { state: ListState<FanTicket>; onMore: () => void; onRetry: () => void }) {
  return (
    <>
      <LoadNote state={state} />
      {state.kind === 'ready' && state.items.length === 0 ? <p className="t-sm muted">{EMPTY.tickets}</p> : null}
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 티켓. 입장 코드는 싣지 않습니다</caption>
            <thead>
              <tr>
                <th scope="col">공연</th>
                <th scope="col">좌석</th>
                <th scope="col">상태</th>
                <th scope="col">양도</th>
                <th scope="col">보유자</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((t) => (
                <tr key={t.ticketId}>
                  <td>{shown(t.title)}</td>
                  <td className="t-xs">{shown(t.seatLabel)}</td>
                  <td className="t-xs">{t.status}</td>
                  <td className="t-xs">{t.transferLocked ? '잠김' : '가능'}</td>
                  <td className="t-xs">{t.holderIsPayer ? '결제자' : '양도받음'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <More state={state} onMore={onMore} onRetry={onRetry} />
    </>
  );
}

function TransfersTable({ state, onMore, onRetry }: { state: ListState<FanTransfer>; onMore: () => void; onRetry: () => void }) {
  return (
    <>
      <LoadNote state={state} />
      {state.kind === 'ready' && state.items.length === 0 ? <p className="t-sm muted">{EMPTY.transfers}</p> : null}
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 양도 요청. 상대 닉네임은 가린 값입니다</caption>
            <thead>
              <tr>
                <th scope="col">방향</th>
                <th scope="col">상대</th>
                <th scope="col">상태</th>
                <th scope="col">요청</th>
                <th scope="col">끝</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((t) => (
                <tr key={t.offerId}>
                  <td>{directionLabel(t.direction)}</td>
                  <td>{shown(t.counterpartNicknameMasked)}</td>
                  <td className="t-xs">{t.status}</td>
                  <td className="t-xs">{kstDateTime(t.createdAt)}</td>
                  <td className="t-xs">{t.closedAt ? kstDateTime(t.closedAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <More state={state} onMore={onMore} onRetry={onRetry} />
    </>
  );
}

function QueueTable({ state, onMore, onRetry }: { state: ListState<FanQueueEntry>; onMore: () => void; onRetry: () => void }) {
  return (
    <>
      <LoadNote state={state} />
      {state.kind === 'ready' && state.items.length === 0 ? <p className="t-sm muted">{EMPTY.queue}</p> : null}
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">본인 확인을 요청한 건이 있을 때만 보이는 대기 참여. 순번·위험 점수는 없습니다</caption>
            <thead>
              <tr>
                <th scope="col">공연</th>
                <th scope="col">상태</th>
                <th scope="col">들어온 때</th>
                <th scope="col">끝난 때</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((q, i) => (
                <tr key={`${q.eventId}-${i}`}>
                  <td>{shown(q.title)}</td>
                  <td className="t-xs">{q.status}</td>
                  <td className="t-xs">{kstDateTime(q.enteredAt)}</td>
                  <td className="t-xs">{q.endedAt ? kstDateTime(q.endedAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <More state={state} onMore={onMore} onRetry={onRetry} />
    </>
  );
}

function CasesTable({ state, onMore, onRetry }: { state: ListState<FanCase>; onMore: () => void; onRetry: () => void }) {
  return (
    <>
      <LoadNote state={state} />
      {state.kind === 'ready' && state.items.length === 0 ? <p className="t-sm muted">{EMPTY.cases}</p> : null}
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬이 당사자인 문의·CS 처리함 건</caption>
            <thead>
              <tr>
                <th scope="col">종류</th>
                <th scope="col">상태</th>
                <th scope="col">기한</th>
                <th scope="col">접수</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {state.items.map((c) => (
                <tr key={c.caseId}>
                  <td>{caseKindLabel(c.kind)}</td>
                  <td>{caseStatusLabel(c.status)}</td>
                  <td className="t-xs">{dueStateLabel(c.dueState)}</td>
                  <td className="t-xs">{kstDateTime(c.createdAt)}</td>
                  <td>
                    <Link className="btn btn-outline btn-sm" to={`/cs/inbox/${c.caseId}`}>
                      건 열기
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <More state={state} onMore={onMore} onRetry={onRetry} />
    </>
  );
}
