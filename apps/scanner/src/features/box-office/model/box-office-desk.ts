// 매표 창구 하나의 상태와 서버를 부르는 차례(ADR-0648, docs/features/box-office.md §5). React를 모르므로 훅이 구독한다.
// - 결제 결과는 서버만 안다. 답을 잃으면 실패라고 말하지 않고 다시 읽어 지금 상태를 보인다.
// - 표의 QR 글자는 뽑는 동안만 메모리에 두고, 저장하거나 기록하지 않는다.
import type { BoxOfficeInfo, BoxOfficeSeat, PaperTicket, ScannerApi, TicketReissueReason, WalkupCancelReason, WalkupSale } from '../../../shared/api/client.ts';
import { ScannerApiError } from '../../../shared/api/client.ts';

/** 결과를 기다리는 판매가 있을 때와 없을 때 다시 읽는 사이 [가정] */
export const WAITING_POLL_MS = 2_000;
export const IDLE_POLL_MS = 15_000;

export type BoxOfficeApi = Pick<
  ScannerApi,
  | 'boxOffice'
  | 'setBoxOffice'
  | 'boxOfficeSeats'
  | 'walkupSales'
  | 'holdWalkupSeats'
  | 'startWalkupPayment'
  | 'stopWalkupSale'
  | 'paperTickets'
  | 'confirmTicketPrint'
  | 'reissueTickets'
  | 'cancelWalkupSale'
>;

export interface DeskNotice {
  tone: 'success' | 'warning' | 'danger';
  text: string;
}

export interface DeskView {
  state: 'loading' | 'ready' | 'failed';
  office?: BoxOfficeInfo;
  /** 지금 팔 수 있는 좌석(매표 담당만 받는다) */
  seats: readonly BoxOfficeSeat[];
  /** 고른 좌석. 고른 차례다 */
  picked: readonly BoxOfficeSeat[];
  /** 최신순 */
  sales: readonly WalkupSale[];
  /** 펼쳐 보는 판매 */
  current?: WalkupSale;
  /** 지금 뽑는 표. 다 뽑았다고 확인하면 지운다 */
  printing?: { saleId: string; tickets: readonly PaperTicket[] };
  isSending: boolean;
  notice?: DeskNotice;
}

export interface BoxOfficeDeskDeps {
  api: BoxOfficeApi;
  eventId: string;
  /** 좌석을 파는 사람인가(매표 담당). 현장 책임자는 팔지 않는다 */
  isSeller: boolean;
  newKey(): string;
  /** 서버가 끝낸 세션이면 로그인 화면으로 보내고 참을 준다 */
  endIfRefused(error: unknown): boolean;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

const isWaiting = (sale: WalkupSale): boolean =>
  sale.status === 'COLLECTING' || (sale.status === 'SOLD' && !sale.ticketsReady) || (sale.status === 'CANCELED' && sale.refundStatus === 'PENDING');

/** 서버가 분명히 거절했는가. 5xx와 끊김은 처리됐는지 알 수 없다 */
const isRefusal = (error: unknown): error is ScannerApiError => error instanceof ScannerApiError && error.status < 500;

const REFUSAL_TEXT: Record<string, string> = {
  'walkup-seat-unavailable': '고른 좌석이 방금 잡혔거나 팔렸습니다. 다시 골라 주세요',
  'box-office-not-ready': '아직 열 수 없습니다. 아래에 남은 것을 확인해 주세요',
  'box-office-unsettled': '끝나지 않은 판매가 있어 닫을 수 없습니다',
  'walkup-sale-in-progress': '잡아 둔 판매가 이미 있습니다. 그 판매를 먼저 끝내 주세요',
  'walkup-sale-not-cancellable': '취소할 수 없는 판매입니다. 이미 입장했거나 취소할 수 있는 시간이 지났습니다',
  'onsite-payment-unavailable': '결제 단말기를 쓸 수 없습니다. 다른 방법으로 받지 말고 책임자에게 알려 주세요',
};
/** 보낸 뒤에 할 말. refused는 이 일에서만 달리 말할 거절 문구다 */
interface SendTexts {
  done?: string;
  refused?: Record<string, string>;
}
const LOST_ANSWER = '서버의 답을 받지 못했습니다. 지금 상태를 다시 읽었습니다. 화면의 상태를 보고 이어 가 주세요';

export class BoxOfficeDesk {
  readonly #d: BoxOfficeDeskDeps;
  #view: DeskView = { state: 'loading', seats: [], picked: [], sales: [], isSending: false };
  readonly #listeners = new Set<() => void>();
  #timer: unknown;
  #isRunning = false;
  /** 다시 읽기의 차례. 그사이 무엇을 보냈으면 늦게 온 답을 버린다 */
  #readNo = 0;
  /** 답을 잃은 좌석 잡기를 다시 보낼 때 같은 키를 쓴다 */
  #hold: { seats: string; key: string } | undefined;

  constructor(d: BoxOfficeDeskDeps) {
    this.#d = d;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };
  snapshot = (): DeskView => this.#view;

  start(): void {
    this.#isRunning = true;
    void this.refresh();
  }

  stop(): void {
    this.#isRunning = false;
    this.#readNo += 1;
    this.#d.clearTimer(this.#timer);
  }

  /** 매표소·판매·좌석을 다시 읽는다. 실패하면 앞의 값을 남긴다 */
  async refresh(): Promise<void> {
    const no = ++this.#readNo;
    this.#d.clearTimer(this.#timer);
    try {
      const [office, sales] = await Promise.all([this.#d.api.boxOffice(this.#d.eventId), this.#d.api.walkupSales()]);
      const seats = this.#d.isSeller && office.status === 'OPEN' ? await this.#d.api.boxOfficeSeats(this.#d.eventId) : [];
      if (no !== this.#readNo) return;
      this.#received(office, sales, seats);
    } catch (error) {
      if (no !== this.#readNo || this.#d.endIfRefused(error)) return;
      if (this.#view.state !== 'ready') this.#set({ state: 'failed' });
    }
    this.#schedule();
  }

  #received(office: BoxOfficeInfo, sales: readonly WalkupSale[], seats: readonly BoxOfficeSeat[]): void {
    const { current, picked } = this.#view;
    // 이 창구가 잡아 둔 판매는 화면을 다시 열어도 잃지 않게 저절로 편다
    const held = sales.find((s) => s.mine && s.status === 'HELD');
    const free = new Set(seats.map((s) => s.seatId));
    this.#set({
      state: 'ready',
      office,
      sales,
      seats,
      picked: picked.filter((s) => free.has(s.seatId)),
      current: held ?? (current && (sales.find((s) => s.saleId === current.saleId) ?? current)),
    });
  }

  #schedule(): void {
    if (!this.#isRunning) return;
    this.#d.clearTimer(this.#timer);
    const ms = this.#view.sales.some(isWaiting) ? WAITING_POLL_MS : IDLE_POLL_MS;
    this.#timer = this.#d.setTimer(() => void this.refresh(), ms);
  }

  // ---- 좌석 고르기 ----

  togglePick(seat: BoxOfficeSeat): void {
    const { picked, office } = this.#view;
    if (picked.some((s) => s.seatId === seat.seatId)) this.#set({ picked: picked.filter((s) => s.seatId !== seat.seatId) });
    else if (office && picked.length < office.maxSeatsPerSale) this.#set({ picked: [...picked, seat] });
  }

  openSale(saleId: string | undefined): void {
    this.#set({ current: this.#view.sales.find((s) => s.saleId === saleId), notice: undefined });
  }

  // ---- 서버에 보내기 ----

  openOffice = (): Promise<void> => this.#send(() => this.#d.api.setBoxOffice(this.#d.eventId, 'OPEN'), { done: '매표소를 열었습니다' });
  closeOffice = (): Promise<void> => this.#send(() => this.#d.api.setBoxOffice(this.#d.eventId, 'CLOSED'), { done: '매표소를 닫았습니다' });

  async holdSeats(): Promise<void> {
    const seatIds = this.#view.picked.map((s) => s.seatId).sort();
    if (seatIds.length === 0) return;
    const seats = seatIds.join(',');
    if (this.#hold?.seats !== seats) this.#hold = { seats, key: this.#d.newKey() };
    const { key } = this.#hold;
    await this.#sendSale(async () => {
      try {
        const sale = await this.#d.api.holdWalkupSeats(seatIds, key);
        this.#hold = undefined;
        return sale;
      } catch (error) {
        if (isRefusal(error)) this.#hold = undefined;
        throw error;
      }
    });
    if (this.#view.current) this.#set({ picked: [] });
  }

  pay = (saleId: string): Promise<void> => this.#sendSale(() => this.#d.api.startWalkupPayment(saleId));
  /** 금액이 단말기에 닿지 않았을 때 같은 판매를 다시 보낸다. 서버가 같은 번호로 보내므로 두 번 결제되지 않는다. 닿았는지는 답으로 알 수 없어 단말기를 보게 한다 */
  resendPayment = (saleId: string): Promise<void> => this.#sendSale(() => this.#d.api.startWalkupPayment(saleId), {
      done: '단말기로 금액을 다시 보냈습니다. 단말기 화면을 확인해 주세요',
      refused: { 'walkup-sale-state-conflict': '다시 보내지 않았습니다. 이미 결제됐거나 끝난 판매입니다' },
    });
  stopSale = (saleId: string): Promise<void> => this.#sendSale(() => this.#d.api.stopWalkupSale(saleId));
  cancelSale = (saleId: string, reason: WalkupCancelReason): Promise<void> => this.#sendSale(() => this.#d.api.cancelWalkupSale(saleId, reason), { done: '판매를 취소했습니다. 돈은 결제한 카드로 돌아갑니다' });

  /** 옛 표를 무효로 하고 새 표를 바로 인쇄한다 */
  async reissue(saleId: string, reason: TicketReissueReason): Promise<void> {
    await this.#send(
      async () => {
        const tickets = await this.#d.api.reissueTickets(saleId, reason, this.#d.newKey());
        this.#set({ printing: { saleId, tickets } });
      },
      { done: '옛 표를 무효로 했습니다. 새 표를 인쇄해 주세요', refused: { 'walkup-sale-state-conflict': '표를 다시 뽑을 수 없습니다. 이미 입장했거나 취소된 판매입니다' } },
    );
  }

  async loadTickets(saleId: string): Promise<void> {
    await this.#send(async () => {
      const tickets = await this.#d.api.paperTickets(saleId);
      this.#set({ printing: { saleId, tickets } });
    });
  }

  async confirmPrinted(): Promise<void> {
    const { printing } = this.#view;
    if (!printing) return;
    await this.#sendSale(() => this.#d.api.confirmTicketPrint(printing.saleId), { done: '표를 건네주세요' });
    // 답을 잃었으면 표를 남겨 다시 확인하게 한다
    if (this.#view.current?.printedAt !== undefined) this.closePrinting();
  }

  closePrinting(): void {
    this.#set({ printing: undefined });
  }

  /** 판매 하나를 바꾸고 그 판매를 편다 */
  #sendSale(call: () => Promise<WalkupSale>, says?: SendTexts): Promise<void> {
    return this.#send(async () => {
      const sale = await call();
      this.#set({ current: sale, sales: [sale, ...this.#view.sales.filter((s) => s.saleId !== sale.saleId)] });
    }, says);
  }

  /** 한 번에 하나만 보낸다. 끝나면 언제나 다시 읽어 서버의 상태로 맞춘다. */
  async #send(call: () => Promise<unknown>, { done, refused }: SendTexts = {}): Promise<void> {
    if (this.#view.isSending) return;
    this.#readNo += 1;
    this.#set({ isSending: true, notice: undefined });
    let notice: DeskNotice | undefined = done === undefined ? undefined : { tone: 'success', text: done };
    try {
      await call();
    } catch (error) {
      if (this.#d.endIfRefused(error)) return;
      notice = isRefusal(error) ? { tone: 'danger', text: refused?.[error.type] ?? REFUSAL_TEXT[error.type] ?? error.title } : { tone: 'warning', text: unknownText(error) };
    }
    await this.refresh();
    this.#set({ isSending: false, notice });
  }

  #set(patch: Partial<DeskView>): void {
    this.#view = { ...this.#view, ...patch };
    for (const fn of this.#listeners) fn();
  }
}

const unknownText = (error: unknown): string => (error instanceof ScannerApiError ? REFUSAL_TEXT[error.type] : undefined) ?? LOST_ANSWER;
