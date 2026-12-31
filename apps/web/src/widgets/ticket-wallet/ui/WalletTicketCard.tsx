'use client';
// 마이 티켓의 표 카드 한 장. 표는 목록 받기(wallet-sync/sync)를 마쳐야 그리므로 그 조각과 함께 첫 화면 뒤에 받는다(docs/frontend.md §5.8).
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AdmissionDeviceLiveState } from '@/entities/admission-device';
import { entryStartedAt } from '@/features/wallet-device-key/browser';
import type { WalletCard } from '@/features/wallet-sync';
import { cx } from '@/shared/lib/cx';
import { ticketActionsOf } from '../model/ticket-actions';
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
    case '종이 표':
    case '입장함':
      return 'badge badge-success';
    case '양도 요청 중':
    case '취소 접수됨':
    case '확인 중':
    case '일정 변경':
      return 'badge badge-warning';
    case '무효':
    case '공연 취소됨':
      return 'badge badge-danger';
    default:
      return 'badge';
  }
}

function ActionButton({ href, enabled, noteId, children }: { href: string; enabled: boolean; noteId: string; children: ReactNode }) {
  if (!enabled) {
    return (
      <button className="btn btn-outline" type="button" aria-disabled="true" aria-describedby={noteId}>
        {children}
      </button>
    );
  }
  return (
    <Link className="btn btn-outline" href={href} prefetch={false}>
      {children}
    </Link>
  );
}

function TicketActionRow({ card, offline }: { card: WalletCard; offline: boolean }) {
  const actions = ticketActionsOf(card, { nowMs: Date.now(), offline });
  if (!actions) return null;
  const base = `/my/tickets/${encodeURIComponent(card.ticketId)}`;
  const noteId = `wt-act-${card.ticketId}`;
  return (
    <div className="col gap-1.5">
      <div className="grid grid-cols-3 gap-2" role="group" aria-label={`${card.title ?? '티켓'} 할 일`}>
        <ActionButton href={`${base}/transfer`} enabled={actions.transfer} noteId={noteId}>
          양도하기
        </ActionButton>
        <ActionButton href={`${base}/addons`} enabled={actions.addons} noteId={noteId}>
          부가 상품
        </ActionButton>
        <ActionButton href={`${base}/cancel`} enabled={actions.cancel} noteId={noteId}>
          예매 취소
        </ActionButton>
      </div>
      <p className="t-xs muted" id={noteId}>
        {actions.note}
      </p>
    </div>
  );
}

export interface TicketCardProps {
  card: WalletCard;
  qrFallback: ReactNode;
  admission: AdmissionDeviceLiveState;
  /** 목록을 받지 못해 저장된 표를 보이는 중 */
  offline: boolean;
}

export function TicketCard({ card, qrFallback, admission, offline }: TicketCardProps) {
  const hid = `wt-${card.ticketId}`;
  const muted = card.badge === '지난 공연' || card.badge === '환급됨' || card.badge === '무효' || card.badge === '공연 취소됨';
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
          {card.seatText ? <p className="t-sm">{card.seatText}</p> : null}
        </div>
        <span className={badgeClass(card)}>{card.badgeDetail ? `${card.badge} ${card.badgeDetail}` : card.badge}</span>
      </div>
      {card.note ? <p className="t-sm">{card.note}</p> : null}
      {card.onPaper ? <p className="t-sm">매표소에서 종이 표로 받았습니다. 입장할 때 종이 표를 보여 주세요. 이 티켓의 휴대폰 QR은 쓸 수 없습니다.</p> : null}
      {card.received ? <p className="t-sm muted">보낸 분 {card.receivedFromNickname ?? '회원'}</p> : null}
      {card.showQr ? (
        <DeviceQrLazy
          ticketId={card.ticketId}
          label={card.qrLabel}
          fallback={qrFallback}
          admission={admission}
          offline={offline}
          binding={{ boundKeyId: card.admissionKeyId, entryStarted: entryStartedAt(card, Date.now()) }}
          boothReissue={
            <Link className="btn btn-secondary btn-block" href={`/my/tickets/${encodeURIComponent(card.ticketId)}/reissue`} prefetch={false}>
              현장 부스에서 다시 받기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          }
        />
      ) : null}
      <TicketActionRow card={card} offline={offline} />
      {card.received || offline ? null : (
        <Link className="link-more" href="/my/orders" prefetch={false}>
          예매 내역에서 예매 확인서 보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      )}
      {/* 받은 사람에게는 예매 내역이 없으므로 판매자와 공연 정보로 가는 길을 여기에 둔다 */}
      {card.received && card.sellerName ? (
        <p className="t-sm muted">
          판매자 {card.sellerName}{' '}
          <Link className="link" href={`/events/${encodeURIComponent(card.eventId)}`} prefetch={false}>
            공연 정보와 판매자 연락처 보기
          </Link>
        </p>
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
