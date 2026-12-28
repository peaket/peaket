// SCR-048 승인하려고 고르는 값: 회차 규모, 요청 아티스트·공연장 연결, 확인 항목 여섯. 규모·연결과 휠체어석 확인이 승인 본문이 된다(linkageBody).
import { useEffect, useMemo, useState } from 'react';
import { initialScales, validateApproval, validateLinkage, type ResolvedLinkage, type SaleReviewDetail, type ShowScale } from './sale-review';

export interface PlaceItem {
  placeId: string;
  name: string;
  address: string;
}

/** 승인 전에 보는 여섯 가지(d5 §7.9 ②) */
export const REVIEW_CHECKS = [
  { key: 'seller', label: '판매자 신원정보와 사업자 진위' },
  { key: 'display', label: '표시 사항(휠체어석 포함)' },
  { key: 'policy', label: '판매 정책 상한(공제율·양도)' },
  { key: 'linkage', label: '아티스트·공연장 연결' },
  { key: 'pg', label: '결제사 지정' },
  { key: 'payout', label: '지급대행 등록과 예금주 일치' },
] as const;
export type ReviewCheckKey = (typeof REVIEW_CHECKS)[number]['key'];

export function useApprovalDraft({ detail, readAt, staleIssue }: { detail: SaleReviewDetail; readAt: number; staleIssue: string | null }) {
  const [scales, setScales] = useState<Record<string, ShowScale | ''>>({});
  /** 운영자가 고른 연결 값(요청 아티스트 이름 → ID, 공연장 ID) */
  const [resolved, setResolved] = useState<ResolvedLinkage>({ artists: {}, placeId: null });
  const [checked, setChecked] = useState<ReadonlySet<ReviewCheckKey>>(new Set());
  /** 요청한 새 공연장에 이을 공연장. 승인 확인 창도 그 이름을 보인다 */
  const [selectedPlace, setSelectedPlace] = useState<PlaceItem | null>(null);

  // 상세를 새로 읽을 때마다(같은 값이 와도) 고르던 규모·연결·확인 표시를 그 판에 맞춰 다시 시작한다. 앞 판을 보고 한 확인으로 승인하지 않게 한다
  useEffect(() => {
    setScales(initialScales(detail.events));
    setResolved({ artists: {}, placeId: detail.placeId });
    setSelectedPlace(null);
    setChecked(new Set());
  }, [readAt]);

  const approvalIssues = useMemo(() => [...(staleIssue ? [staleIssue] : []), ...validateApproval(detail, scales), ...validateLinkage(detail, resolved)], [detail, scales, resolved, staleIssue]);

  return {
    scales,
    chooseScale: (eventId: string, scale: ShowScale) => setScales((prev) => ({ ...prev, [eventId]: scale })),
    resolved,
    chooseArtist: (name: string, artistId: string) => setResolved((prev) => ({ ...prev, artists: { ...prev.artists, [name]: artistId } })),
    setSelectedPlace: (place: PlaceItem | null) => {
      setSelectedPlace(place);
      setResolved((prev) => ({ ...prev, placeId: place?.placeId ?? null }));
    },
    selectedPlaceName: selectedPlace?.name ?? null,
    checked,
    toggleCheck: (key: ReviewCheckKey) =>
      setChecked((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    /** 운영자가 표시 사항의 휠체어석 줄을 확인했는가(승인 본문 accessibleSeatingCheck, ADR-0401 결정 1). 확인할 줄이 없으면 싣지 않는다 */
    seatingChecked: checked.has('display') && detail.accessibleSeating !== null,
    /** 비어 있어야 승인할 수 있다 */
    approvalIssues,
  };
}

export type ApprovalDraft = ReturnType<typeof useApprovalDraft>;
