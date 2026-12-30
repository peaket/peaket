'use client';
// SCR-002 위의 겹침 창들(보드 SCR-002 모달 상태, d5 §5.2 ⑯·상태 표). 휴대폰은 아래 시트, 태블릿·데스크톱은 대화상자다.
// - 안내 모달 셋(CMP-019 info): 예매 안내사항(접는 항목) · 취소·환불 안내사항 · 판매자 정보
// - 다른 기기·탭에서 대기 중 → ( 처음 기기를 쓸 수 없나요? › ) → 다시 참가 확인
// - 후기 쓰기 이유 대화상자: 자격 없음 · 비로그인
// 여는 버튼은 DetailModalTrigger(같은 Provider 안 어디서나). 후기 전체·쓰기·신고 모달(SCR-016)은 discovery 담당의 위젯이다.
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { afterLoad } from '@/shared/lib/after-load';
import { lazyPart } from '@/shared/lib/lazy-part';
import type { DetailSeller, EventDetail } from '../model/detail';

/** 상세 위 겹침 창 이름 */
export type DetailModal = 'dup' | 'rejoin' | 'guide' | 'refund' | 'seller' | 'revNo' | 'revGuest';

/** 창의 글과 표는 눌러야 보이므로 첫 화면이 그려진 뒤 받아 둔다(docs/frontend.md §5.8) */
const loadViews = () => import('./DetailModalViews').then((m) => m.DetailModalViews);
const DetailModalViews = lazyPart(loadViews);

const OpenContext = createContext<(m: DetailModal) => void>(() => {});

export interface DetailModalsProps {
  initial: DetailModal | null;
  /** 판매자 상호(중개자 고지) */
  sellerName: string;
  /** 판매자 신원정보 7항목(판매 승인이 다 확인한 공연만, ADR-0200 결정 4) */
  seller: DetailSeller | undefined;
  /** 대기실과 순번(정렬 방식 표준 문구) */
  sortText: string;
  perPerson: number;
  refundFees: EventDetail['refundFees'];
  loginHref: string;
  children: ReactNode;
}

export type DetailModalViewsProps = Omit<DetailModalsProps, 'initial' | 'children'> & { open: DetailModal | null; setOpen: (m: DetailModal | null) => void };

export function DetailModalsProvider({ initial, children, ...values }: DetailModalsProps) {
  const [open, setOpen] = useState<DetailModal | null>(initial);
  // 닫히는 움직임을 그리도록 한 번 연 뒤에는 계속 둔다
  const [opened, setOpened] = useState(initial !== null);
  if (open !== null && !opened) setOpened(true);
  useEffect(() => afterLoad(() => void loadViews().catch(() => undefined)), []);
  return (
    <OpenContext.Provider value={setOpen}>
      {children}
      {opened ? <DetailModalViews {...values} open={open} setOpen={setOpen} /> : null}
    </OpenContext.Provider>
  );
}

/** 같은 Provider 안에서 겹침 창 하나를 여는 버튼 */
export function DetailModalTrigger({
  modal,
  className,
  style,
  children,
}: {
  modal: DetailModal;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const open = useContext(OpenContext);
  return (
    <button className={className} style={style} type="button" aria-haspopup="dialog" onClick={() => open(modal)}>
      {children}
    </button>
  );
}
