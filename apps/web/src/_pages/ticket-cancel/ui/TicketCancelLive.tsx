'use client';
// SCR-038 예매 취소 실제 화면(d5 §5.20, docs/frontend.md §4.1·§4.2.4, ADR-0328).
// 차례: 티켓·견적 읽기 → 견적의 refundAccountRequired로 재인증 purpose를 정하고 재인증(/reauth/{provider})으로 떠남 →
// 돌아와 /reauth/token으로 토큰을 메모리에 받음 → (계좌가 필요하면) 마지막 확인 안에서 계좌 입력 → POST /v1/ticket-cancellations.
// 계좌 칸은 재인증에서 돌아온 뒤에만 그린다(왕복은 전체 페이지 이동이라 미리 적은 값이 사라진다, RV-03). 계좌는 저장하지 않고 본문에만 싣는다.
// 카드 끝 4자리는 계약에 없어 '원결제 수단'으로만 쓴다.
// 주소의 표가 골라진 채 열리고, 같은 예매로 내가 가진 표를 함께 골라 재인증 한 번으로 취소한다(ADR-0672).
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Button } from '@peaket/ds/Button';
import { NoticeBanner } from '@peaket/ds/NoticeBanner';
import { refundAccountShape } from '@peaket/validation/refund-account';
import { bookingsChanged } from '@/shared/api/bookings-changed';
import { WebQueryProvider } from '@/shared/api/query-client';
import { reauthFailureText } from '@/shared/lib/reauth-failure';
import { pickupReauthToken, submitReauthForm } from '@/shared/lib/reauth-return';
import { AppShell } from '@/widgets/app-shell';
import { CancelFeeTable } from '@/widgets/cancel-fee-table';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { errorOf, keyForBody, reauthPurposeOf, sendFailureOf, takePending, writePending, type AttemptKey, type CancelError, type CancelPurpose, type ProblemLike, type StorageLike } from '../model/cancel-flow';
import { cancelQuery } from '../api/cancel-query';
import { ticketResultsOf, totalOf, type TicketResult } from '../model/cancel-tickets';
import { refundMethodText } from '../model/view';
import { TicketPicker, TransferRequestLink } from './TicketPicker';

const won = (n: number) => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

// 계좌 입력과 결과 카드는 그릴 때만 받는다(첫 묶음·실제 화면 첫 묶음에서 뺀다, frontend §5.8)
const AccountSection = dynamic(() => import('./AccountSection').then((m) => m.AccountSection), { ssr: false });
const ResultCard = dynamic(() => import('./ResultCard').then((m) => m.ResultCard), { ssr: false });

/** 표준 sessionStorage를 화면 저장소 모양으로 쓴다(브라우저가 막으면 null) */
const tabStore: StorageLike = {
  getItem(k) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem(k, v) {
    try {
      sessionStorage.setItem(k, v);
    } catch {
      // 저장하지 못하면 돌아온 뒤 이어 가지 못하고 다시 인증한다(계좌·토큰은 원래 저장하지 않는다)
    }
  },
  removeItem(k) {
    try {
      sessionStorage.removeItem(k);
    } catch {
      // 위와 같다
    }
  },
};

export interface TicketCancelLiveProps {
  ticketId: string;
}

export function TicketCancelLive(props: TicketCancelLiveProps) {
  return (
    <WebQueryProvider>
      <TicketCancel {...props} />
    </WebQueryProvider>
  );
}

type TicketCancelProps = TicketCancelLiveProps;

function TicketCancel({ ticketId }: TicketCancelProps) {
  const client = useQueryClient();
  const read = useQuery(cancelQuery(ticketId));
  const { event, targets } = read.data ?? { event: null, targets: [] };
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set([ticketId]));
  // 견적이 있는 표만 고를 수 있다. 읽는 사이에 취소할 수 없게 된 표는 저절로 빠진다
  const chosen = targets.flatMap((t) => (t.quote && selected.has(t.ticketId) ? [{ ...t, quote: t.quote }] : []));
  const total = totalOf(chosen.map((t) => t.quote));
  const only = chosen.length === 1 ? chosen[0]! : null;
  const postponement = chosen.find((t) => t.quote.postponement)?.quote.postponement;
  const chosenLabel = only ? only.seatLabel || '이 티켓' : `티켓 ${chosen.length}장`;
  const readFailure = read.data || read.isFetching || !read.error ? null : errorOf(read.error as ProblemLike);
  const [token, setToken] = useState<string | null>(null);
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  /** 견적은 계좌가 필요 없다고 했지만 서버가 취소 요청에 계좌를 요구했다 */
  const [accountDemanded, setAccountDemanded] = useState(false);
  const needAccount = accountDemanded || total.accountRequired;
  const [account, setAccount] = useState({ bankCode: '', accountNumber: '', holderName: '' });
  const [accountError, setAccountError] = useState<string | null>(null);
  const [error, setError] = useState<CancelError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<readonly TicketResult[] | null>(null);
  const started = useRef(false);
  const keyRef = useRef<string | null>(null);
  const attemptRef = useRef<AttemptKey | null>(null);

  // 처음 한 번: 재인증에서 돌아왔으면 표시를 한 번 꺼내 토큰을 받는다.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const pending = takePending(tabStore);
      if (!pending || pending.ticketId !== ticketId) return;
      keyRef.current = pending.key;
      if (pending.selected) setSelected(new Set(pending.selected));
      const r = await pickupReauthToken();
      if (r.kind === 'token') {
        setToken(r.token);
        setAwaitingConfirm(true);
        setNotice('다시 로그인한 확인을 마쳤습니다. 환급 내용을 확인한 뒤 취소해 주세요');
      } else {
        setNotice(`다시 로그인하지 못했습니다: ${reauthFailureText(r.reason)}`);
      }
    })();
    // 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async (reauthToken: string) => {
    // 화면에 보인 환급액을 함께 보낸다. 그사이 공제가 달라졌으면 서버가 취소하지 않는다(ADR-0671)
    const body: { tickets: { ticketId: string; expectedRefundAmount: number }[]; refundAccount?: { bankCode: string; accountNumber: string; holderName: string } } = {
      tickets: chosen.map((t) => ({ ticketId: t.ticketId, expectedRefundAmount: t.quote.refundAmount })),
      ...(needAccount
        ? {
            refundAccount: {
              bankCode: account.bankCode,
              accountNumber: account.accountNumber,
              holderName: account.holderName,
            },
          }
        : {}),
    };
    if (needAccount) {
      const shape = refundAccountShape(body.refundAccount);
      if (!shape.ok) {
        setAccountError('은행과 계좌번호, 예금주를 다시 확인해 주세요');
        return;
      }
      body.refundAccount = shape.value;
    }
    setBusy(true);
    setError(null);
    setAccountError(null);
    try {
      const [{ FAN_OPERATIONS: OPERATIONS }, api] = await Promise.all([import('@peaket/api-client'), import('@/shared/api')]);
      const sender = api.browserApiClient();
      if (!sender) throw new Error('no-client');
      // 같은 본문이면 같은 키, 계좌를 더한 새 본문이면 새 키다(frontend §4.1 '멱등키')
      const attempt = keyForBody(attemptRef.current, body, () => keyRef.current ?? crypto.randomUUID());
      attemptRef.current = attempt;
      keyRef.current = attempt.key;
      // Idempotency-Key는 attempt.key다. 같은 본문의 다시 시도는 같은 키, 계좌를 더한 새 본문은 새 키다.
      const r = await api.withFanRefresh(() =>
        sender.send(OPERATIONS.createTicketCancellations, {
          body,
          idempotencyKey: attempt.key,
          headers: { 'X-Reauth-Token': reauthToken },
        }),
      );
      setResults(ticketResultsOf(r.data, chosen));
      void bookingsChanged(client);
      setToken(null);
      setAwaitingConfirm(false);
      setNotice(null);
      attemptRef.current = null;
      keyRef.current = null;
    } catch (e) {
      const mapped = errorOf(e as ProblemLike);
      setError(mapped);
      // 503 reauth-unavailable을 포함한 모든 오류에서 토큰 폐기·확인 화면 소멸은 조건 없이 한다.
      // 403 reauth-required·503은 토큰만 버리고 새 재인증을 받는다. 처리기가 던지면 멱등 키 행이
      // 되돌아가므로 같은 본문은 같은 키로 다시 보낸다(RV-04, platform/idempotency.ts).
      const failed = sendFailureOf(mapped.kind, reauthToken);
      setToken(failed.token);
      setAwaitingConfirm(failed.awaitingConfirm);
      if (failed.resetAttempt) {
        attemptRef.current = null;
        keyRef.current = null;
      }
      if (mapped.kind === 'account-invalid') {
        // 400은 재인증 앞에서 막히므로 토큰을 쓰지 않았다. 계좌만 고쳐 같은 토큰으로 다시 보낼 수 있다
        setAccountError(mapped.text);
        return;
      }
    } finally {
      setBusy(false);
    }
  };

  /** 재인증으로 떠난다. purpose는 견적의 refundAccountRequired(또는 422 뒤 계좌 필요)로 정한다 */
  const startReauth = async (purpose: CancelPurpose) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const [{ FAN_OPERATIONS: OPERATIONS }, api] = await Promise.all([import('@peaket/api-client'), import('@/shared/api')]);
      const sender = api.browserApiClient();
      if (!sender) throw new Error('no-client');
      const r = await api.withFanRefresh(() => sender.send<{ providers?: { provider?: unknown }[] }>(OPERATIONS.getIdentityProviders));
      const provider = (r.data.providers ?? []).map((p) => p.provider).find((p): p is string => typeof p === 'string' && p.length > 0);
      if (!provider) {
        setNotice('다시 로그인할 수단을 찾지 못했습니다. 로그인 수단을 확인한 뒤 다시 시도해 주세요');
        return;
      }
      keyRef.current ??= crypto.randomUUID();
      writePending(tabStore, { ticketId, key: keyRef.current, selected: chosen.map((t) => t.ticketId) });
      submitReauthForm(provider, `/my/tickets/${encodeURIComponent(ticketId)}/cancel`, purpose);
    } catch (e) {
      const mapped = errorOf(e as ProblemLike);
      setNotice(mapped.text);
    } finally {
      setBusy(false);
    }
  };

  /** 취소하지 못한 표만 골라 새 요청으로 다시 한다. 금액이 달라졌을 수 있어 견적을 새로 읽는다 */
  const retry = (ticketIds: readonly string[]) => {
    if (results?.some((r) => r.error?.kind === 'account-required')) setAccountDemanded(true);
    setSelected(new Set(ticketIds));
    setResults(null);
    void read.refetch();
  };

  const purpose = reauthPurposeOf({ refundAccountRequired: needAccount });
  const accountReady = account.bankCode !== '' && account.accountNumber !== '' && account.holderName !== '';
  const confirming = token !== null && awaitingConfirm;
  const blockedOnly = targets.length === 1 && targets[0]?.blocked ? targets[0] : null;

  return (
    <AppShell>
      <main className="page-main px-4 pt-4 pb-8 md:px-6 md:pt-5 md:pb-10 lg:px-8 lg:pt-8 lg:pb-16" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[600px] gap-6 lg:max-w-[976px] lg:gap-7">
          <div className="col gap-2">
            <Link className="row t-sm gap-0.5 self-start text-(--text-muted)" href="/my/tickets">
              <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
              마이 티켓
            </Link>
            <h1 className="t-xl lg:text-2xl">예매 취소</h1>
            {event ? (
              <p className="t-sm muted lg:text-md">
                {event.eventTitle || '공연'}
                {event.placeName ? ` · ${event.placeName}` : ''}
                {targets.length === 1 && targets[0]?.seatLabel ? ` · ${targets[0].seatLabel}` : ''}
              </p>
            ) : null}
          </div>

          <div className="col gap-3" aria-live="polite">
            {notice ? <NoticeBanner tone="info" role="status">{notice}</NoticeBanner> : null}
            {error ? (
              <NoticeBanner tone={error.kind === 'reauth' || error.kind === 'reauth-unavailable' ? 'warning' : 'danger'} role="alert">
                {error.text}
                {error.kind === 'conflict' ? (
                  <>
                    {' '}
                    <Link className="link" href="/my/tickets">
                      예매 내역 보기
                    </Link>
                  </>
                ) : null}
                {error.traceId ? <TraceLine traceId={error.traceId} /> : null}
              </NoticeBanner>
            ) : null}
          </div>

          {!read.data && !readFailure ? <PageLoadingSkeleton label="티켓과 환급액을 불러오는 중" lines={4} /> : null}
          {readFailure ? (
            <div className="card col gap-3 p-4 md:p-5" role="alert">
              <p className="t-md">{readFailure.text}</p>
              {readFailure.traceId ? <TraceLine traceId={readFailure.traceId} /> : null}
              <Button variant="secondary" onClick={() => void read.refetch()}>
                다시 시도
              </Button>
            </div>
          ) : null}

          {results || targets.length > 0 ? (
            <>
              {results ? (
                <ResultCard results={results} accountUsed={needAccount && accountReady} onRetry={retry} />
              ) : (
                <>
                  {blockedOnly ? (
                    <NoticeBanner tone="warning" role="alert">
                      {blockedOnly.isTransferPending ? (
                        <>
                          {blockedOnly.blocked} <TransferRequestLink ticketId={blockedOnly.ticketId} seatLabel={blockedOnly.seatLabel} />
                        </>
                      ) : (
                        `${blockedOnly.blocked}. 예매 내역에서 진행 상태를 확인해 주세요`
                      )}
                    </NoticeBanner>
                  ) : null}
                  {targets.length > 1 ? <TicketPicker targets={targets} selected={selected} locked={confirming || busy} onChange={setSelected} /> : null}
                  {postponement ? (
                    <NoticeBanner tone="info" role={null} title={`공연 일정이 ${postponement.postponedText}으로 바뀌었습니다`}>
                      원하면 공제 없이 전액 환급받을 수 있습니다. {postponement.closesText}까지 신청해 주세요
                    </NoticeBanner>
                  ) : null}
                  <section className="card col gap-3.5 p-4 md:px-5 md:py-[18px]" aria-labelledby="h-quote">
                    <div className="row between gap-2">
                      <h2 className="t-md fw-b lg:text-lg" id="h-quote">
                        환급 예상액
                      </h2>
                      <span className="badge badge-primary">{only?.seatLabel || `티켓 ${chosen.length}장`}</span>
                    </div>
                    <dl className="kv">
                      <dt>결제 금액</dt>
                      <dd className="num">{won(total.price)}</dd>
                      <dt>취소 수수료{only && only.quote.deductionRate > 0 ? `(${Math.round(only.quote.deductionRate * 100)}%)` : ''}</dt>
                      <dd className="num">{total.deduction > 0 ? `−${won(total.deduction)}` : '없음'}</dd>
                      <dt className="kv-total">환급 예상액</dt>
                      <dd className="kv-total num">{won(total.refund)}</dd>
                      <dt>환급 수단</dt>
                      <dd>{refundMethodText(needAccount, accountReady)}</dd>
                    </dl>
                    {chosen[0]?.quote.basis ? <p className="t-xs muted">{chosen[0].quote.basis}</p> : null}
                    {chosen[0] && !postponement ? (
                      <details>
                        <summary className="t-sm mb-2">이 예매의 취소 시점별 공제율</summary>
                        <CancelFeeTable refundFees={chosen[0].quote.refundFees} />
                      </details>
                    ) : null}
                    {total.afterEntryClose ? (
                      <NoticeBanner tone="warning" role={null} title="입장 기록 마감 뒤 환급">
                        입장이 시작된 뒤 취소하면 티켓은 바로 쓸 수 없게 되고, 환급은 입장 기록 마감 뒤 입장하지 않은 것이 확인되면 실행합니다
                      </NoticeBanner>
                    ) : null}
                  </section>

                  {needAccount ? (
                    <p className="t-sm muted">가상계좌로 결제한 예매라 다시 로그인한 뒤 환불받을 계좌를 받습니다. 계좌는 저장하지 않고 환불 요청에만 씁니다.</p>
                  ) : null}

                  <section className="card col gap-3 p-4 md:px-5 md:py-[18px]" aria-labelledby="h-action">
                    <h2 className="t-md fw-b lg:text-lg" id="h-action">
                      {confirming ? '마지막 확인' : '다시 로그인하고 계속'}
                    </h2>
                    {token && awaitingConfirm ? (
                      <>
                        <p className="t-sm">
                          {chosenLabel}을 취소하고 {won(total.refund)}을 {refundMethodText(needAccount, accountReady)}으로 환급합니다. 취소하면 되돌릴 수 없습니다.
                        </p>
                        {needAccount && token && awaitingConfirm ? (
                          <AccountSection account={account} error={accountError} onChange={setAccount} />
                        ) : null}
                        <div className="col gap-2">
                          <Button variant="danger" size="lg" block loading={busy} onClick={() => void send(token)} disabled={chosen.length === 0 || read.isFetching}>
                            예매를 취소하고 {won(total.refund)}을 환급받습니다
                          </Button>
                          <Button
                            variant="ghost"
                            block
                            disabled={busy}
                            onClick={() => {
                              setToken(null);
                              setAwaitingConfirm(false);
                              keyRef.current = null;
                              attemptRef.current = null;
                              setNotice('예매를 취소하지 않았습니다');
                            }}
                          >
                            예매 유지하기
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="t-sm muted">
                          예매 취소는 되돌릴 수 없어 로그인한 분이 맞는지 한 번 더 확인합니다. 다시 로그인한 뒤 5분 안에 취소를 마쳐야 합니다.
                        </p>
                        <Button
                          size="lg"
                          block
                          loading={busy}
                          disabled={chosen.length === 0 || read.isFetching}
                          onClick={() => void startReauth(purpose)}
                        >
                          다시 로그인하고 계속
                        </Button>
                        {error?.kind === 'reauth' || error?.kind === 'reauth-unavailable' ? (
                          <p className="t-xs muted">새로 다시 로그인하면 같은 취소를 이어서 보냅니다.</p>
                        ) : null}
                      </>
                    )}
                  </section>

                  <p className="t-xs muted">
                    환급은 원결제 수단으로 3영업일 안에 시작합니다. 카드사나 은행에 따라 실제로 돌려받는 날은 더 늦을 수 있습니다.{' '}
                    <Link className="link" href="/my/tickets">
                      예매 내역 보기
                    </Link>
                  </p>
                </>
              )}
            </>
          ) : null}
        </div>
      </main>
    </AppShell>
  );
}

/** 5xx에서만 보이는 문의용 번호(G3). 서버 title·detail은 그리지 않는다 */
function TraceLine({ traceId }: { traceId: string }) {
  return (
    <span className="t-xs muted block">
      문의 번호 <span className="mono">{traceId}</span>
    </span>
  );
}
