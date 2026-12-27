'use client';
// SCR-023 [상품 정산] 실제 API 판(openapi listPartnerProductSettlements). 정산서를 읽어 요약과 목록을 잇는다.
// 목록 그리기는 StatementList, 이의의 입력과 전송은 DisputeDialog가 갖는다.
import { useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { listProductSettlements, type ProductSettlementPage, type SettlementStatement } from '@/shared/api/partner-live';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ListRefreshError, ListRest } from '@/shared/ui/ListRest';
import { latestWeekPayout, won } from '../../model/settlement-live';
import { DisputeDialog } from './DisputeDialog';
import { NoticeBanner, type Notice } from './NoticeBanner';
import { StatementCards, StatementTable } from './StatementList';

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
              <StatementTable statements={items} onDispute={openDispute} />
              <StatementCards statements={items} onDispute={openDispute} />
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
