'use client';
// SCR-023 [상품 정산] 실제 API 판(openapi listPartnerProductSettlements·createPartnerSettlementDispute).
// 이의를 같은 키로 다시 보내면 서버가 처음 답을 준다. 409는 다른 창이나 다른 사람이 먼저 냈다는 뜻일 수 있어 목록을 다시 읽어 본다.
import { useState } from 'react';
import { ADMIN_ONLY_REASON } from '@/entities/partner-user';
import { AdminOnly, useAdminGate } from '@/features/admin-only';
import { StatementDownload } from '@/features/statement-download';
import { createSettlementDispute, downloadStatement, listProductSettlements, type ProductSettlementPage, type SettlementStatement } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict } from '@/shared/api/problem';
import { useAttemptKeys, type AttemptKeys } from '@/shared/lib/use-attempt-keys';
import { apiKey } from '@peaket/api-client/query/key';
import { useQueryClient } from '@tanstack/react-query';
import { settlementDisputed } from '@/shared/api/queries/merch';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { useSending } from '@/shared/lib/use-sending';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ListRefreshError, ListRest } from '@/shared/ui/ListRest';
import { Modal } from '@/shared/ui/Modal';
import {
  adjustmentText,
  DISPUTE_REASONS,
  canDispute,
  disputeFailureText,
  disputeDueText,
  latestWeekPayout,
  periodText,
  statementTitle,
  statusBadge,
  statusText,
  won,
} from '../../model/settlement-live';
import { NoticeBanner, type Notice } from './NoticeBanner';

interface DisputeDialogProps {
  statement: SettlementStatement;
  keys: AttemptKeys;
  refresh: () => Promise<readonly SettlementStatement[] | null>;
  onClose: () => void;
  /** 창을 닫고 목록 위에 결과를 알린다 */
  onEnd: (notice: Notice) => void;
}

function DisputeDialog({ statement, keys, refresh, onClose, onEnd }: DisputeDialogProps) {
  const queryClient = useQueryClient();
  const { noteRefusal } = useAdminGate();
  const [reasonCode, setReasonCode] = useState<(typeof DISPUTE_REASONS)[number]['code'] | null>(null);
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { isSending: busy, send } = useSending();
  const needDetail = reasonCode === 'OTHER';

  async function submit() {
    if (reasonCode === null) {
      setError('이의 사유를 골라 주세요.');
      return;
    }
    if (needDetail && !detail.trim()) {
      setError('그 밖의 사유는 설명을 적어야 보냅니다.');
      return;
    }
    const { statementId } = statement;
    if (!statementId) {
      setError('정산서 번호가 없어 이의를 낼 수 없습니다.');
      return;
    }
    const body = { reasonCode, ...(detail.trim() ? { detail: detail.trim() } : {}) };
    setError(null);
    try {
      await keys.send(statementId, JSON.stringify(body), (key) => createSettlementDispute(statementId, body, key));
    } catch (e) {
      await explain(e, statementId);
      return;
    }
    onEnd({ kind: 'ok', text: '이의를 접수했습니다. 그 정산서만 지급을 멈추고 PEAKET이 확인합니다.' });
    settlementDisputed(queryClient);
    void refresh();
  }

  async function explain(e: unknown, statementId: string) {
    if (noteRefusal(e)) {
      onEnd({ kind: 'error', text: `이의를 내지 못했습니다. ${ADMIN_ONLY_REASON}` });
      return;
    }
    const text = disputeFailureText(e);
    setError(text);
    if (!isAnswerLost(e) && !isConflict(e)) return;
    const now = (await refresh())?.find((s) => s.statementId === statementId);
    if (now?.status === 'DISPUTED') onEnd({ kind: 'ok', text: '이 정산서는 이의 처리 중입니다. 더 내지 않아도 됩니다.' });
    else if (now && !canDispute(now)) onEnd({ kind: 'error', text });
  }

  return (
    <Modal id="ps-dispute-live" defaultOpen labelledBy="pd-t" describedBy="pd-d" maxWidth={520} persistent={busy} onClose={onClose}>
      <h2 className="dialog-title" id="pd-t">
        상품 정산서 이의 제기
      </h2>
      <p className="t-sm muted" id="pd-d">
        {statementTitle(statement)} · {periodText(statement)} · 지급액 {won(statement.payoutAmount)}
      </p>
      <NoticeBanner notice={error === null ? null : { kind: 'error', text: error }} />
      <fieldset className="col" style={{ gap: 8 }} role="radiogroup" aria-labelledby="pd-code-l">
        <legend className="label" id="pd-code-l" style={{ marginBottom: 8 }}>
          이의 사유 (필수)
        </legend>
        {DISPUTE_REASONS.map((r) => (
          <label key={r.code} className="check-row" style={{ alignItems: 'flex-start' }}>
            <input className="rd" type="radio" name="pd-code" checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} />
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{r.label}</span>
              <span className="t-xs muted">{r.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="pd-detail">
          설명 {needDetail ? '(필수)' : '(선택)'}
        </label>
        <textarea className="textarea" id="pd-detail" style={{ minHeight: 96 }} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} />
      </div>
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={onClose}>
          닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void send(submit)}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          이의 제기하기
        </button>
      </div>
    </Modal>
  );
}

/** 이의 제기 버튼. 실무자에게는 이유 글과 함께 꺼 둔다. 표와 휴대폰 카드가 함께 있어 id를 나눈다 */
function DisputeButton({ statement, index, block = false, onOpen }: { statement: SettlementStatement; index: number; block?: boolean; onOpen: () => void }) {
  const { isMember } = useAdminGate();
  if (!canDispute(statement)) return null;
  const className = block ? 'btn btn-outline btn-block' : 'btn btn-outline btn-sm';
  if (isMember)
    return (
      <AdminOnly isMember id={`ps-live-dp-${index}${block ? '-m' : ''}`} className={className}>
        이의 제기
      </AdminOnly>
    );
  return (
    <button className={className} type="button" onClick={onOpen}>
      이의 제기
    </button>
  );
}

/** 날짜 가운데가 아니라 '~' 뒤에서만 줄을 바꾼다 */
function PeriodCell({ text }: { text: string }) {
  const [start, end] = text.split(' ~ ');
  if (end === undefined) return text;
  return (
    <>
      <span className="nowrap">{start} ~</span> <span className="nowrap">{end}</span>
    </>
  );
}

function StatementFile({ statement, block = false }: { statement: SettlementStatement; block?: boolean }) {
  const { statementId } = statement;
  if (!statementId) return null;
  return (
    <StatementDownload
      subject={`${statementTitle(statement)} ${periodText(statement)}`}
      download={(format) => downloadStatement(statementId, format)}
      className={block ? 'btn btn-outline btn-block' : 'btn btn-outline btn-sm'}
    />
  );
}

export function LiveSettlementSection() {
  const { list, reload, readMore, refresh } = usePagedList<SettlementStatement, ProductSettlementPage>({
    queryKey: apiKey('/v1/partner/product-settlements', { query: { limit: 100 } }),
    freshness: 'decision',
    start: () => (cursor, signal) => listProductSettlements({ ...(cursor ? { cursor } : {}), limit: 100 }, signal),
    idOf: (s) => s.statementId ?? `${s.pgStore}|${s.periodStart}|${s.revision}`,
  });
  const [dispute, setDispute] = useState<SettlementStatement | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const disputeKeys = useAttemptKeys();
  const items = list.status === 'ready' ? list.items : [];
  const latest = latestWeekPayout(items);
  // 다음 쪽이 있는데 읽은 것이 모두 한 주면, 그 주의 나머지가 아직 뒤에 있을 수 있다
  const isWeekUnfinished = list.status === 'ready' && list.nextCursor !== null && latest?.count === items.length;
  const awaiting = list.status === 'ready' ? list.firstPage.awaitingSettlementAmount : null;

  function openDispute(statement: SettlementStatement) {
    setNotice(null);
    setDispute(statement);
  }

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="h-ps">
      <div className="section-title">
        <h2 id="h-ps">상품 정산</h2>
      </div>
      <p className="t-sm muted">
        굿즈와 티켓 연동 부가 상품은 회차 정산서와 따로 상품 정산서로 냅니다. 결제 상점마다 한 주(월~일, KST)에 정산 기준일이 든 항목을 매주 첫 영업일에 계산하고,
        계산일로부터 4영업일 뒤 지급합니다.
      </p>

      <NoticeBanner notice={notice} />
      {list.status === 'loading' ? <LoadingCard label="상품 정산서를 불러오는 중입니다" /> : null}
      {list.status === 'failed' ? <ErrorCard title="상품 정산서를 불러오지 못했습니다" error={list.error} onRetry={reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      <ListRefreshError list={list} title="상품 정산서를 다시 불러오지 못했습니다. 아래는 앞서 불러온 모습입니다" onRetry={() => void refresh()} />

      {list.status === 'ready' ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="상품 정산 요약">
            <div className="stat max-md:col-span-2">
              <span className="stat-label">정산 대기</span>
              <span className="t-lg num">{awaiting === undefined || awaiting === null ? '확인할 수 없음' : won(awaiting)}</span>
              <span className="stat-meta">아직 정산서에 들지 않은 주문의 금액입니다. 수수료를 빼기 전이고, 반품 처리 중인 주문은 빠집니다</span>
            </div>
            <div className="stat card is-selected max-md:col-span-2">
              <span className="stat-label">가장 최근 주의 지급액</span>
              <span className="t-lg num max-md:text-[24px] max-md:leading-8">{latest === null ? '정산서 없음' : won(latest.amount)}</span>
              {latest === null ? null : (
                <span className="stat-meta">
                  {latest.period} · {isWeekUnfinished ? '지금까지 불러온 ' : ''}정산서 {latest.count.toLocaleString('ko-KR')}건 합계
                </span>
              )}
            </div>
          </div>
          {items.length === 0 ? (
            <EmptyCard title="아직 상품 정산서가 없습니다">정산 기준일이 지난 주문이 생기면 다음 주 첫 영업일에 계산합니다.</EmptyCard>
          ) : (
            <>
              <div className="table-wrap table-scroll max-md:hidden" role="region" aria-label="결제 상점별 상품 정산서 표" tabIndex={0}>
                <table className="table dense" style={{ minWidth: 920 }}>
                  <caption className="sr-only">상품 정산서, 결제 상점별 금액 항목과 지급 상태</caption>
                  <thead>
                    <tr>
                      <th scope="col">결제 상점</th>
                      <th scope="col">기간</th>
                      <th scope="col" className="r">
                        판매 대금
                      </th>
                      <th scope="col" className="r">
                        환급
                      </th>
                      <th scope="col" className="r">
                        수수료·부가세
                      </th>
                      <th scope="col" className="r">
                        상계
                      </th>
                      <th scope="col" className="r">
                        지급액
                      </th>
                      <th scope="col">상태</th>
                      <th scope="col">
                        <span className="sr-only">내려받기와 이의 제기</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((s, i) => (
                      <tr key={s.statementId ?? i}>
                        <td className="fw-b">{statementTitle(s)}</td>
                        <td className="num">
                          <PeriodCell text={periodText(s)} />
                        </td>
                        <td className="r nowrap">{won(s.grossAmount)}</td>
                        <td className="r nowrap">{won(s.refundAmount)}</td>
                        <td className="r nowrap">{won((s.commissionAmount ?? 0) + (s.commissionVat ?? 0))}</td>
                        <td className="r nowrap">{won(s.offsetAmount)}</td>
                        <td className="r nowrap fw-b">
                          {won(s.payoutAmount)}
                          {s.adjustmentAmount ? <span className="t-xs muted" style={{ display: 'block' }}>{adjustmentText(s.adjustmentAmount)}</span> : null}
                        </td>
                        <td>
                          <div className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
                            <span className={statusBadge(s)}>{statusText(s)}</span>
                            {s.disputeDueAt ? <span className="t-xs muted">이의 기한 {disputeDueText(s)}</span> : null}
                          </div>
                        </td>
                        <td>
                          <div className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
                            <StatementFile statement={s} />
                            <DisputeButton statement={s} index={i} onOpen={() => openDispute(s)} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="col md:hidden" style={{ gap: 12 }} aria-label="상품 정산서">
                {items.map((s, i) => (
                  <li key={s.statementId ?? i} className="card pad col" style={{ gap: 12 }}>
                    <div className="row between wrap" style={{ gap: 8 }}>
                      <h4 className="t-md fw-b">{statementTitle(s)}</h4>
                      <span className={statusBadge(s)}>{statusText(s)}</span>
                    </div>
                    <div className="row between" style={{ gap: 8, alignItems: 'baseline' }}>
                      <span className="t-sm muted">지급액</span>
                      <span className="t-lg num">{won(s.payoutAmount)}</span>
                    </div>
                    {s.adjustmentAmount ? <p className="t-xs muted">{adjustmentText(s.adjustmentAmount)}</p> : null}
                    <dl className="kv" style={{ rowGap: 6 }}>
                      <dt>기간</dt>
                      <dd>{periodText(s)}</dd>
                      <dt>판매 대금</dt>
                      <dd>{won(s.grossAmount)}</dd>
                      <dt>환급</dt>
                      <dd>{won(s.refundAmount)}</dd>
                      <dt>수수료·부가세</dt>
                      <dd>{won((s.commissionAmount ?? 0) + (s.commissionVat ?? 0))}</dd>
                      <dt>상계</dt>
                      <dd>{won(s.offsetAmount)}</dd>
                    </dl>
                    <StatementFile statement={s} block />
                    <DisputeButton statement={s} index={i} block onOpen={() => openDispute(s)} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <ListRest list={list} onMore={readMore} />
          <p className="t-xs muted">지급액 = 판매 대금 − 환급 − 중개수수료와 부가세 − 미수금 상계 ± 수기 조정. 판매 대금에는 구매자가 낸 처음 배송비가 들어갑니다.</p>
        </>
      ) : null}

      {dispute ? (
        <DisputeDialog
          statement={dispute}
          keys={disputeKeys}
          refresh={refresh}
          onClose={() => setDispute(null)}
          onEnd={(next) => {
            setDispute(null);
            setNotice(next);
          }}
        />
      ) : null}
    </section>
  );
}
