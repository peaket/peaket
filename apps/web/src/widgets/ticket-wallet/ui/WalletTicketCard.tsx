'use client';
// 마이 티켓의 표 카드 한 장. 표는 목록 받기(wallet-sync/sync)를 마쳐야 그리므로 그 조각과 함께 첫 화면 뒤에 받는다(docs/frontend.md §5.8).
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AdmissionDeviceLiveState } from '@/entities/admission-device';
import type { WalletCard } from '@/features/wallet-sync';
import { cx } from '@/shared/lib/cx';
import { canReturn } from '../model/transfer-rules';
import { DeviceQrLazy, ReturnActionLazy as ReturnAction } from './wallet-lazy';

const SUMMARY_FAILED = '공연 정보를 불러오지 못했습니다';

let kst: Intl.DateTimeFormat | undefined;

/** 회차 시작 글(KST, 예 10/25(일) 18:00). 표가 있을 때만 만든다 */
function whenText(iso: string | null): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  kst ??= new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  return kst.format(new Date(at));
}

/** 배지 색(보드 CMP-028의 색 규칙: 유효 초록·진행 중 노랑·끝남 회색·무효 빨강) */
function badgeClass(card: WalletCard): string {
  switch (card.badge) {
    case '사용 가능':
    case '받은 티켓':
      return 'badge badge-success';
    case '양도 요청 중':
    case '취소 접수됨':
    case '확인 중':
      return 'badge badge-warning';
    case '무효':
      return 'badge badge-danger';
    default:
      return 'badge';
  }
}

export function TicketCard({ card, qrFallback, admission }: { card: WalletCard; qrFallback: ReactNode; admission: AdmissionDeviceLiveState }) {
  const hid = `wt-${card.ticketId}`;
  const muted = card.badge === '지난 공연' || card.badge === '환급됨' || card.badge === '무효';
  const when = whenText(card.startsAt);
  const sub = [when, card.placeName].filter(Boolean).join(' · ');
  return (
    <article className={cx('col gap-3', muted ? 'card-flat px-4 py-[14px] lg:px-5 lg:py-4' : 'card p-4 lg:p-5')} aria-labelledby={hid}>
      <div className="row between items-start gap-2">
        <div className="col min-w-0 gap-1">
          <h3 className={cx('t-md fw-b', (muted || card.title === null) && 'muted')} id={hid}>
            {card.title ?? SUMMARY_FAILED}
          </h3>
          {sub ? <p className="t-sm muted">{sub}</p> : null}
        </div>
        <span className={badgeClass(card)}>{card.badge}</span>
      </div>
      {card.note ? <p className="t-sm">{card.note}</p> : null}
      {card.received ? <p className="t-sm muted">보낸 분 {card.receivedFromNickname ?? '회원'}</p> : null}
      {card.showQr ? (
        <DeviceQrLazy
          ticketId={card.ticketId}
          label={card.qrLabel}
          fallback={qrFallback}
          admission={admission}
          boothReissue={
            <Link className="btn btn-secondary btn-block" href={`/my/tickets/${encodeURIComponent(card.ticketId)}/reissue`} prefetch={false}>
              현장 부스에서 다시 받기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          }
        />
      ) : null}
      {card.received &&
      card.badge === '받은 티켓' &&
      canReturn({ ticketId: card.ticketId, status: card.status, received: card.received, eventStartsAt: card.startsAt ?? undefined, entryOpensAt: card.entryOpensAt ?? undefined }, Date.now()) ? (
        <ReturnAction ticketId={card.ticketId} eventId={card.eventId} />
      ) : null}
      {card.pendingOfferId ? (
        <Link className="link-more" href={`/my/tickets/${encodeURIComponent(card.ticketId)}/transfer`}>
          요청 보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      ) : null}
    </article>
  );
}
