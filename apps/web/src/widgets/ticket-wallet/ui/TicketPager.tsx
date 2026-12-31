'use client';
// 같은 회차의 표를 한 장씩 크게 보이고 넘긴다(SCR-013, ADR-0708 결정 7). 일행이 한 휴대폰으로 함께 들어갈 때 쓴다.
// 주소를 옮기지 않고 저장된 표만 바꿔 그리므로 인터넷이 없어도 넘어간다.
import { useRef, type ReactNode, type TouchEvent } from 'react';
import type { AdmissionDeviceLiveState } from '@/entities/admission-device';
import type { WalletCard } from '@/features/wallet-sync';
import { groupsShownTogether, swipeStepOf } from '../model/shown-together';
import { TicketCard } from './WalletTicketCard';

export interface TicketPagerProps {
  /** 함께 넘길 표. 두 장 이상이다 */
  cards: readonly WalletCard[];
  current: WalletCard;
  onShow(ticketId: string): void;
  /** 목록에서 열었을 때만 있다 */
  onClose?: (() => void) | undefined;
  qrFallback: ReactNode;
  admission: AdmissionDeviceLiveState;
  offline: boolean;
}

export function TicketPager({ cards, current, onShow, onClose, qrFallback, admission, offline }: TicketPagerProps) {
  const at = cards.indexOf(current);
  const go = (step: number) => {
    const next = cards[at + step];
    if (next) onShow(next.ticketId);
  };
  const swipe = useSwipe(go);
  const isFirst = at === 0;
  const isLast = at === cards.length - 1;

  return (
    <section className="col mx-auto w-full max-w-[480px] gap-3" aria-label="표 한 장씩 보이기">
      <div className="row between gap-2">
        <button className="btn btn-outline btn-lg" type="button" aria-disabled={isFirst || undefined} onClick={() => go(-1)}>
          <i className="ic ic-chevron-left" aria-hidden="true" />
          이전 표
        </button>
        <p className="t-md fw-b num" role="status">
          <span aria-hidden="true">
            {at + 1} / {cards.length}
          </span>
          <span className="sr-only">
            표 {cards.length}장 가운데 {at + 1}번째. {current.seatText ?? ''}
          </span>
        </p>
        <button className="btn btn-primary btn-lg" type="button" aria-disabled={isLast || undefined} onClick={() => go(1)}>
          다음 표
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </button>
      </div>
      <div {...swipe}>
        <TicketCard key={current.ticketId} card={current} qrFallback={qrFallback} admission={admission} offline={offline} />
      </div>
      <p className="t-sm muted">한 장을 찍은 뒤 [다음 표]를 누르거나 옆으로 밀어 주세요.</p>
      {onClose ? (
        <button className="btn btn-secondary btn-block" type="button" onClick={onClose}>
          목록으로 돌아가기
        </button>
      ) : null}
    </section>
  );
}

/** 표가 여러 장인 회차마다 [한 장씩 보이기]. 없으면 아무것도 그리지 않는다 */
export interface ShowTogetherListProps {
  cards: readonly WalletCard[];
  /** 이 기기의 입장 키. 아직 읽지 못했으면 없다 */
  deviceKeyId?: string | undefined;
  onShow(ticketId: string): void;
}

export function ShowTogetherList({ cards, deviceKeyId, onShow }: ShowTogetherListProps) {
  const groups = groupsShownTogether(cards, deviceKeyId);
  if (groups.length === 0) return null;
  return (
    <ul className="col gap-2">
      {groups.map(([first, ...rest]) =>
        first ? (
          <li key={first.eventId} className="card-flat row between wrap gap-2 px-4 py-3">
            <span className="t-md">
              {first.title ? `${first.title} ` : ''}표 {rest.length + 1}장
            </span>
            <button className="btn btn-outline" type="button" onClick={() => onShow(first.ticketId)}>
              한 장씩 보이기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </button>
          </li>
        ) : null,
      )}
    </ul>
  );
}

function useSwipe(go: (step: number) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: ({ touches }: TouchEvent) => {
      const [finger, second] = [touches[0], touches[1]];
      // 두 손가락은 확대다
      start.current = finger && !second ? { x: finger.clientX, y: finger.clientY } : null;
    },
    onTouchEnd: ({ changedTouches }: TouchEvent) => {
      const finger = changedTouches[0];
      if (!start.current || !finger) return;
      const step = swipeStepOf(finger.clientX - start.current.x, finger.clientY - start.current.y);
      start.current = null;
      if (step !== 0) go(step);
    },
  };
}
