'use client';
// 아래 요약 줄(d5 §6.5 ⑧): 좌석 수 · 등급별 수 · 예상 매출 · 휠체어석 수. HOT-220만 마친 화면은 휠체어석 수만 보이고
// 기준 검사(W1~W3)·겹침·도형 밖 경고는 HOT-230이 더한다(ADR-0264 결정 1).
import { useStore } from 'zustand';
import { seatTotal } from '../model/doc';
import { tierSummary } from '../model/price-tiers';
import type { EditorStore } from '../model/store';
import { useSeatChecks } from './use-seat-checks';

export function Summary({ store }: { store: EditorStore }) {
  const doc = useStore(store, (s) => s.doc);
  const total = seatTotal(doc);
  const tiers = tierSummary(doc);
  const wheel = doc.order.reduce((n, id) => n + doc.sections[id]!.seats.filter((x) => x.wheelchair).length, 0);
  const restricted = doc.order.reduce((n, id) => n + doc.sections[id]!.seats.filter((x) => x.restrictedView).length, 0);
  const revenue = tiers.reduce((n, t) => n + t.revenue, 0);
  // 서버 저장 전에 같은 검사기로 화면에서도 경고를 보인다(ADR-0264 결정 15). 저장을 막지 않는다
  // gateGaps는 입장 게이트가 빠진 판매 대상 좌석이다. 저장은 되지만 판매 승인을 요청할 수 없다(ADR-0554)
  const { warnings, gateGaps } = useSeatChecks(doc);
  const outside = warnings.find((w) => w.code === 'SEAT_OUTSIDE_SHAPE')?.seatCount ?? 0;
  return (
    <section className="card row wrap" aria-label="좌석 요약" style={{ padding: '10px 14px', gap: 14 }}>
      <span className="t-sm" data-testid="summary-seats">{`좌석 ${total.toLocaleString('ko-KR')}`}</span>
      <span className="t-sm">{`구역 ${doc.order.length.toLocaleString('ko-KR')}`}</span>
      {tiers.map((t) => (
        <span key={t.tierId} className="t-sm muted">{`${t.name} ${t.seats.toLocaleString('ko-KR')}`}</span>
      ))}
      <span className="t-sm">{`예상 매출 ₩${revenue.toLocaleString('ko-KR')}`}</span>
      <span className="t-sm">{`휠체어석 ${wheel.toLocaleString('ko-KR')}`}</span>
      {restricted > 0 ? <span className="t-sm">{`시야 제한 ${restricted.toLocaleString('ko-KR')}`}</span> : null}
      {warnings.length > 0 ? <span className="t-sm fw-b" role="status">{`확인 필요 ${warnings.length}`}</span> : null}
      {outside > 0 ? <span className="t-sm fw-b" role="status">{`위치 확인 ${outside.toLocaleString('ko-KR')}석`}</span> : null}
      {gateGaps.length > 0 ? (
        <span className="t-sm fw-b" role="status">{`입장 게이트 없음 ${gateGaps.reduce((n, g) => n + g.missingSeats, 0).toLocaleString('ko-KR')}석(${gateGaps.map((g) => g.name).slice(0, 3).join(', ')}${gateGaps.length > 3 ? ` 외 ${gateGaps.length - 3}구역` : ''})`}</span>
      ) : null}
    </section>
  );
}
