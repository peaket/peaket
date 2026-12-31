// 월렛 카드의 [양도하기]·[부가 상품]·[예매 취소](SCR-013 ③, d5 §5.13). 마감과 자격은 서버가 다시 본다. 여기서는 눌러도 되는지와 안 되는 까닭만 고른다.
import type { WalletCard } from '../../../features/wallet-sync/model.ts';

/** 양도는 공연 시작 2시간 전과 입장 시작 가운데 이른 때까지다(POL-018) */
const TRANSFER_CLOSES_BEFORE_MS = 2 * 60 * 60 * 1000;

export interface TicketActions {
  readonly transfer: boolean;
  readonly addons: boolean;
  readonly cancel: boolean;
  /** 못 누르는 버튼의 까닭이나 기한 안내 */
  readonly note: string;
}

const deadline = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

const timeOf = (iso: string | null): number | undefined => {
  const at = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(at) ? undefined : at;
};

function transferClosesAt(card: Pick<WalletCard, 'startsAt' | 'entryOpensAt'>): number | undefined {
  const startsAt = timeOf(card.startsAt);
  const times = [startsAt === undefined ? undefined : startsAt - TRANSFER_CLOSES_BEFORE_MS, timeOf(card.entryOpensAt)].filter((t) => t !== undefined);
  return times.length > 0 ? Math.min(...times) : undefined;
}

/** 결제한 사람이 가진 유효한 표에만 버튼이 있다. 받은 표(돌려주기만)와 끝난 표는 undefined다 */
export function ticketActionsOf(card: WalletCard, { nowMs, offline }: { nowMs: number; offline: boolean }): TicketActions | undefined {
  if (card.received) return undefined;
  if (card.badge === '양도 요청 중') return { transfer: false, addons: !offline, cancel: false, note: '양도 요청을 철회한 뒤 취소할 수 있습니다' };
  if (card.badge !== '사용 가능' && card.badge !== '일정 변경' && card.badge !== '종이 표') return undefined;
  if (offline) return { transfer: false, addons: false, cancel: false, note: '인터넷에 연결되면 양도·부가 상품·예매 취소를 할 수 있습니다' };

  const startsAt = timeOf(card.startsAt);
  if (startsAt !== undefined && nowMs >= startsAt) return { transfer: false, addons: true, cancel: false, note: '공연이 시작되어 양도와 예매 취소를 할 수 없습니다' };

  if (card.onPaper) return { transfer: false, addons: true, cancel: true, note: '종이 표로 받은 티켓은 양도할 수 없습니다. 예매 취소는 공연 시작 전까지 할 수 있습니다' };

  const closesAt = transferClosesAt(card);
  if (closesAt === undefined) return { transfer: true, addons: true, cancel: true, note: '예매 취소는 공연 시작 전까지 할 수 있습니다' };
  const closesText = deadline.format(new Date(closesAt));
  if (nowMs < closesAt) return { transfer: true, addons: true, cancel: true, note: `양도는 ${closesText}까지, 예매 취소는 공연 시작 전까지 할 수 있습니다` };
  return { transfer: false, addons: true, cancel: true, note: `양도 마감(${closesText})이 지났습니다. 입장이 시작된 뒤 취소하면 환급은 입장 기록 마감 뒤에 합니다` };
}
