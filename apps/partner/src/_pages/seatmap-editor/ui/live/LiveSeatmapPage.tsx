'use client';
// 실제 좌석맵 에디터 화면(/events/{소문자 UUID}/seatmap, ?state= 없음, ADR-0264 결정 2). 공연 머리와 휴대폰 안내를 그리고 에디터는 늦게 싣는다.
// 휴대폰 폭에서 무엇을 싣는지는 LiveSeatmapEditor가 정한다(편집 화면 대신 미리보기와 요약 줄, 결정 39).
import { LiveEventFrame, useProductionDetail } from '@/widgets/event-context';
import { LiveSeatmapEditor } from '@/widgets/seatmap-editor';

export function LiveSeatmapPage({ productionId }: { productionId: string }) {
  const production = useProductionDetail(productionId);
  return (
    <LiveEventFrame productionId={productionId} production={production} current="seatmap">
      <div className="md:hidden card pad col" style={{ gap: 6 }}>
        <p className="t-md fw-b">좌석맵 편집은 태블릿이나 데스크톱에서 합니다</p>
        <p className="t-sm muted">큰 화면에서 이 주소를 열어 주세요.</p>
      </div>
      <LiveSeatmapEditor productionId={productionId} />
    </LiveEventFrame>
  );
}
