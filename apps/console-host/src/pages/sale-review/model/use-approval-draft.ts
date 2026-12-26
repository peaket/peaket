// SCR-048 승인하려고 고르는 값: 회차 규모, 요청 아티스트·공연장 연결, 휠체어석 확인. 이 값이 그대로 승인 본문이 된다(linkageBody).
import { useEffect, useMemo, useState } from 'react';
import { initialScales, validateApproval, validateLinkage, type ResolvedLinkage, type SaleReviewDetail, type ShowScale } from './sale-review';

export interface PlaceItem {
  placeId: string;
  name: string;
  address: string;
}

export function useApprovalDraft({ detail, readAt, staleIssue }: { detail: SaleReviewDetail; readAt: number; staleIssue: string | null }) {
  const [scales, setScales] = useState<Record<string, ShowScale | ''>>({});
  /** 운영자가 고른 연결 값(요청 아티스트 이름 → ID, 공연장 ID) */
  const [resolved, setResolved] = useState<ResolvedLinkage>({ artists: {}, placeId: null });
  // 운영자가 표시 사항의 휠체어석 줄을 확인했는지(승인 본문 accessibleSeatingCheck, ADR-0401 결정 1)
  const [seatingChecked, setSeatingChecked] = useState(false);
  /** 찾거나 만든 공연장. 승인 확인 창도 고른 공연장의 이름을 보인다 */
  const [placeItems, setPlaceItems] = useState<PlaceItem[]>([]);

  // 상세를 새로 읽을 때마다(같은 값이 와도) 고르던 규모·연결·확인 표시를 그 판에 맞춰 다시 시작한다. 앞 판을 보고 한 확인으로 승인하지 않게 한다
  useEffect(() => {
    setScales(initialScales(detail.events));
    setResolved({ artists: {}, placeId: detail.placeId });
    setSeatingChecked(false);
  }, [readAt]);

  const approvalIssues = useMemo(() => [...(staleIssue ? [staleIssue] : []), ...validateApproval(detail, scales), ...validateLinkage(detail, resolved)], [detail, scales, resolved, staleIssue]);

  return {
    scales,
    chooseScale: (eventId: string, scale: ShowScale) => setScales((prev) => ({ ...prev, [eventId]: scale })),
    resolved,
    chooseArtist: (name: string, artistId: string) => setResolved((prev) => ({ ...prev, artists: { ...prev.artists, [name]: artistId } })),
    choosePlace: (placeId: string | null) => setResolved((prev) => ({ ...prev, placeId })),
    placeItems,
    setPlaceItems,
    selectedPlaceName: placeItems.find((p) => p.placeId === resolved.placeId)?.name ?? null,
    seatingChecked,
    setSeatingChecked,
    /** 비어 있어야 승인할 수 있다 */
    approvalIssues,
  };
}

export type ApprovalDraft = ReturnType<typeof useApprovalDraft>;
