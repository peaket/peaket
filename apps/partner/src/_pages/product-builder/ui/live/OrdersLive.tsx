'use client';
// SCR-023 [굿즈 주문 현황] 실제 API 판(openapi listPartnerMerchOrderStats). 개인정보 없는 집계만 본다.
import { useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { listMerchOrderStats, type MerchOrderStats } from '@/shared/api/partner-live';
import { kstDate } from '@/shared/lib/kst';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ListRest, readCountText } from '@/shared/ui/ListRest';
import { ProductionsReadState, useAllProductions } from './productions-read';
import { SelectField } from './SelectField';

const n = (v: number) => v.toLocaleString('ko-KR');

const DAY_MS = 86_400_000;

/** 오늘을 넣어 센 최근 며칠의 KST 날짜 */
function recentRange(days: number): { from: string; to: string } {
  const now = Date.now();
  return { from: kstDate(new Date(now - (days - 1) * DAY_MS)), to: kstDate(new Date(now)) };
}

export function LiveOrdersSection() {
  const [period, setPeriod] = useState('30');
  /** 비었으면 전체 */
  const [productionId, setProductionId] = useState('');
  const productionsRead = useAllProductions();
  const { list, reload, readMore } = usePagedList<MerchOrderStats['items'][number], MerchOrderStats>({
    queryKey: apiKey('/v1/partner/merch-order-stats', { query: { period, linkedProductionId: productionId } }),
    start: () => {
      const filter = { ...recentRange(Number(period)), ...(productionId ? { linkedProductionId: productionId } : {}) };
      return (cursor, signal) => listMerchOrderStats({ ...filter, ...(cursor ? { cursor } : {}), limit: 100 }, signal);
    },
    idOf: (row) => row.productId,
  });
  // 합계와 일자는 쪽마다 같고 상품만 나뉘어 온다
  const totals = list.status === 'ready' ? list.firstPage.totals : null;

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="h-orders">
      <div className="section-title">
        <h2 id="h-orders">굿즈 주문 현황</h2>
        <span className="t-xs muted md:text-[14px]">최근 {period}일</span>
      </div>
      <div className="banner banner-info" role="note">
        <i className="ic ic-shield" aria-hidden="true" />
        <div className="banner-body">개인정보 없이 집계만 봅니다. 반품은 판매자가 도착을 확인한 건만 셉니다.</div>
      </div>
      <div className="toolbar max-lg:grid max-lg:grid-cols-2" role="search" aria-label="주문 현황 거르기" style={{ alignItems: 'flex-end', gap: 12 }}>
        <SelectField
          id="o-period"
          label="기간"
          value={period}
          onChange={setPeriod}
          options={[
            { value: '7', label: '최근 7일' },
            { value: '30', label: '최근 30일' },
            { value: '90', label: '최근 90일' },
          ]}
        />
        <SelectField
          id="o-production"
          label="공연"
          value={productionId}
          onChange={setProductionId}
          options={[{ value: '', label: '전체' }, ...productionsRead.productions.map((p) => ({ value: p.productionId, label: p.title }))]}
        />
      </div>
      <ProductionsReadState read={productionsRead} />
      {productionId ? <p className="t-sm muted">이 공연에서 현장 수령하는 주문만 셉니다. 택배 주문은 공연과 이어지지 않습니다.</p> : null}

      {list.status === 'loading' ? <LoadingCard label="주문 현황을 불러오는 중입니다" /> : null}
      {list.status === 'failed' ? <ErrorCard title="주문 현황을 불러오지 못했습니다" error={list.error} onRetry={reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {totals !== null && totals.orderCount === 0 ? <EmptyCard title="아직 주문이 없습니다">고른 기간에 들어온 굿즈 주문이 없습니다.</EmptyCard> : null}

      {list.status === 'ready' && totals !== null && totals.orderCount > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" role="group" aria-label="굿즈 주문 요약">
            <div className="stat">
              <span className="stat-label">주문</span>
              <span className="stat-value">{n(totals.orderCount)}건</span>
              <span className="stat-meta">상품 {readCountText(list.items.length, list.nextCursor)}</span>
            </div>
            <div className="stat">
              <span className="stat-label">판매 수량</span>
              <span className="stat-value">{n(totals.quantity)}개</span>
              <span className="stat-meta">취소·반품을 뺀 수</span>
            </div>
            <div className="stat">
              <span className="stat-label">수령 방식</span>
              <span className="stat-value text-[18px] leading-6 md:max-lg:text-[22px] md:max-lg:leading-[34px] lg:text-[20px] lg:leading-[26px]">
                택배 {n(totals.deliveryOrderCount)}
                <br className="md:max-lg:hidden" />
                <span className="hidden md:max-lg:inline"> · </span>
                현장 수령 {n(totals.pickupOrderCount)}
              </span>
              <span className="stat-meta">주문 건수 기준</span>
            </div>
            <div className="stat">
              <span className="stat-label">취소·반품</span>
              <span className="stat-value">{n(totals.cancelReturnCount)}건</span>
              <span className="stat-meta">도착을 확인한 반품 포함</span>
            </div>
          </div>

          <section className="col" style={{ gap: 10 }} aria-labelledby="h-o-t">
            <h3 className="t-md fw-b" id="h-o-t">
              상품별 주문
            </h3>
            <div className="table-wrap max-md:hidden">
              <table className="table dense">
                <caption className="sr-only">상품별 주문 건수, 판매 수량, 택배와 현장 수령 수량, 취소와 반품 건수</caption>
                <thead>
                  <tr>
                    <th scope="col">상품</th>
                    <th scope="col" className="r">
                      주문
                    </th>
                    <th scope="col" className="r">
                      수량
                    </th>
                    <th scope="col" className="r">
                      택배
                    </th>
                    <th scope="col" className="r">
                      현장 수령
                    </th>
                    <th scope="col" className="r">
                      취소
                    </th>
                    <th scope="col" className="r">
                      반품
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((r) => (
                    <tr key={r.productId}>
                      <td className="fw-b">{r.productName}</td>
                      <td className="r">{n(r.orderCount)}</td>
                      <td className="r">{n(r.quantity)}</td>
                      <td className="r">{n(r.deliveryQuantity)}</td>
                      <td className="r">{n(r.pickupQuantity)}</td>
                      <td className="r">{n(r.cancelCount)}</td>
                      <td className="r">{n(r.returnCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="col md:hidden" style={{ gap: 10 }} aria-label="상품별 주문">
              {list.items.map((r) => (
                <li key={`${r.productId}-m`} className="card-flat pad col" style={{ gap: 4 }}>
                  <span className="fw-b">{r.productName}</span>
                  <span className="t-sm muted">
                    주문 {n(r.orderCount)}건 · 수량 {n(r.quantity)}개 · 택배 {n(r.deliveryQuantity)} · 현장 수령 {n(r.pickupQuantity)} · 취소 {n(r.cancelCount)} · 반품 {n(r.returnCount)}
                  </span>
                </li>
              ))}
            </ul>
            <ListRest list={list} onMore={readMore} />
          </section>

          <section className="col" style={{ gap: 10 }} aria-labelledby="h-o-d">
            <h3 className="t-md fw-b" id="h-o-d">
              일자별 주문
            </h3>
            <div className="table-wrap">
              <table className="table dense">
                <caption className="sr-only">일자별 주문 건수</caption>
                <thead>
                  <tr>
                    <th scope="col">날짜</th>
                    <th scope="col" className="r">
                      주문
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.firstPage.daily.map((d) => (
                    <tr key={d.date}>
                      <th scope="row" className="fw-m" style={{ background: 'transparent', fontSize: 13, color: 'var(--text)' }}>
                        {d.date}
                      </th>
                      <td className="r">{n(d.orderCount)}건</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </section>
  );
}
