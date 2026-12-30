'use client';
// SCR-027 [정산서] 탭 실제 API 판(openapi getPartnerEventSettlements·createPartnerSettlementDispute, ADR-0370 결정 9, d5 §6.10).
// 회차를 고르면 그 회차의 결제사별 정산서를 읽어 표·카드로 그리고, 이의 제기는 파트너 관리자만 한다(답을 잃고 다시 보내면 처음 Idempotency-Key를 쓴다).
// 계좌는 정산서에 끝 4자리만 오고 이 판은 계좌를 그리지 않는다.
// 이 파일은 회차를 골라 읽고 자리를 잡는다. 정산서 그리기는 SettleStatementGroup, 이의의 입력과 전송은 SettleDisputeDialog가 갖는다.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { StatementDownload } from '@/features/statement-download';
import { downloadEventStatements } from '@/shared/api/partner-live';
import { eventCompensationQuery, eventSettlementsQuery } from '@/shared/api/queries/events';
import { settlementDisputed } from '@/shared/api/queries/merch';
import { kstLong } from '@/shared/lib/kst';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import type { SettlementRound } from '../../model/rounds';
import { settleStatementsView, type SettleItemView } from '../../model/settle-live';
import { SettleDisputeDialog } from './SettleDisputeDialog';
import { CompensationCard, SettleTotalTiles } from './SettleOverview';
import { SettleStatementGroup } from './SettleStatementGroup';
import { useRoundChoice } from './use-round-choice';

/** 정산서가 언제 나오는지 */
const statementWhenOf = ({ endsAt }: SettlementRound): string =>
  endsAt === null ? '회차가 끝난 다음 영업일에 계산하고 같은 날 알립니다.' : `${kstLong(endsAt)}에 회차가 끝나고, 다음 영업일에 계산해 같은 날 알립니다.`;

export function LiveSettlePanel({ rounds, startRound }: { rounds: readonly SettlementRound[]; startRound?: string }) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const queryClient = useQueryClient();
  const statements = eventSettlementsQuery(selected);
  const page = asyncReadOf(useQuery({ ...statements, enabled: selected !== '' }));
  const compensation = useQuery({ ...eventCompensationQuery(selected), enabled: selected !== '' });
  const [dispute, setDispute] = useState<SettleItemView | null>(null);
  const disputeKeys = useAttemptKeys();
  /** 방금 낸 이의의 결과. 그 회차를 고른 동안에만 보인다 */
  const [message, setMessage] = useState<{ eventId: string; kind: 'ok' | 'error'; text: string } | null>(null);

  const round = rounds.find((r) => r.eventId === selected);
  if (!round) return <EmptyCard title="회차가 없습니다">정산서를 볼 회차가 아직 없습니다.</EmptyCard>;
  const view = page.status === 'ready' ? settleStatementsView(page.data) : null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="field md:w-[240px] lg:w-[280px]">
        <label className="label" htmlFor="st-live-round">
          회차
        </label>
        <div className="input-group md:h-10 md:[&>select]:text-sm">
          <select id="st-live-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
            {rounds.map((r) => (
              <option key={r.eventId} value={r.eventId}>
                {r.label}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down" aria-hidden="true" />
        </div>
      </div>

      {message?.eventId === selected ? (
        <div className={message.kind === 'ok' ? 'banner banner-success' : 'banner banner-danger'} role={message.kind === 'ok' ? 'status' : 'alert'}>
          <i className={message.kind === 'ok' ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
          <div className="banner-body">{message.text}</div>
        </div>
      ) : null}
      {view?.kycBanner ? (
        <div className="banner banner-info" role="status">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">{view.kycBanner}</div>
        </div>
      ) : null}

      {page.status === 'loading' ? <LoadingCard label="정산서를 불러오는 중입니다" /> : null}
      {page.status === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="정산서를 불러오지 못했습니다" /> : null}
      <RefreshError read={page} title="정산서를 다시 불러오지 못했습니다" />

      {view && view.groups.length === 0 ? (
        <EmptyCard title="아직 정산서가 없습니다">{statementWhenOf(round)}</EmptyCard>
      ) : null}

      {view && view.groups.length > 0 ? <SettleTotalTiles totals={view.totals} /> : null}

      {view && view.groups.length > 0 ? (
        <section className="col" style={{ gap: 10 }} aria-labelledby="ps-live-h">
          <div className="flex flex-col gap-0.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-3 md:gap-y-1">
            <h3 className="t-md fw-b" id="ps-live-h">
              결제사별 정산서
            </h3>
            <StatementDownload key={selected} subject={`${round.label} 회차`} download={(format) => downloadEventStatements(selected, format)} />
            <span className="t-xs muted md:w-full">회차가 끝난 다음 영업일에 계산 · 통지 뒤 2영업일 안에 이의를 낼 수 있습니다</span>
          </div>
          {view.groups.map((g) => (
            <SettleStatementGroup key={g.pg} group={g} onDispute={setDispute} />
          ))}
          <p className="t-xs muted">
            지급액 = 판매 대금 − 환급 − 중개수수료와 부가세 − 미수금 상계 ± 수기 조정. 보류(KYC 필요·계좌 변경 3영업일·잔액 부족·포트원 계좌 불일치·판매 중지)가 풀리면 다음 지급
            묶음으로 지급합니다. 결제사 잔액이 모자라면 지급일을 미룹니다.
          </p>
        </section>
      ) : null}

      {compensation.data ? <CompensationCard summary={compensation.data} /> : null}
      {compensation.isError ? <p className="t-sm muted">배상 요약을 불러오지 못했습니다. 정산서 금액에는 영향이 없습니다.</p> : null}

      {dispute ? (
        <SettleDisputeDialog
          item={dispute}
          keys={disputeKeys}
          onClose={() => setDispute(null)}
          onRefused={(text) => {
            setDispute(null);
            setMessage({ eventId: selected, kind: 'error', text });
          }}
          onDone={() => {
            setDispute(null);
            setMessage({ eventId: selected, kind: 'ok', text: '이의를 접수했습니다. 그 정산서만 지급을 멈추고 PEAKET이 확인합니다.' });
            void queryClient.invalidateQueries({ queryKey: statements.queryKey });
            settlementDisputed(queryClient);
          }}
        />
      ) : null}
    </div>
  );
}
