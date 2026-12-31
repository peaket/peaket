// 예매를 찾아 종이 표로 바꿔 주는 창구의 상태와 서버를 부르는 차례(ADR-0708). React를 모르므로 훅이 구독한다.
// - 예매자 정보와 표의 QR 글자는 메모리에만 둔다. [다음 손님]을 누르거나 화면을 떠나면 지운다.
// - 답을 잃으면 실패라고 말하지 않고 다시 찾아 지금 상태를 보인다. 인쇄를 확인하기 전에는 다시 보내도 같은 종이가 온다.
import { type BookerClaim, type BoxOfficeInfo, type PaperExchangeTicket, type PaperTicket, type ScannerApi, ScannerApiError, type TicketReissueReason } from '../../../shared/api/client.ts';

export type PaperExchangeApi = Pick<ScannerApi, 'boxOffice' | 'findBooking' | 'exchangeForPaper' | 'confirmExchangedPrint'>;

/** 화면에 적은 그대로의 값 */
export type BookerInput = BookerClaim;

export interface PaperExchangeView {
  /** 찾은 예매의 표. 아직 찾지 않았으면 없다 */
  tickets?: readonly PaperExchangeTicket[];
  /** 바꾸려고 고른 표 */
  picked: readonly string[];
  /** 신분증의 이름과 얼굴을 눈으로 확인했다 */
  isIdChecked: boolean;
  /** 지금 뽑는 표. 다 나왔다고 확인하면 지운다 */
  printing?: { office: BoxOfficeInfo; tickets: readonly PaperTicket[] };
  isSending: boolean;
  notice?: { tone: 'success' | 'warning' | 'danger'; text: string };
}

export interface PaperExchangeDeskDeps {
  api: PaperExchangeApi;
  eventId: string;
  newKey(): string;
  /** 서버가 끝낸 세션이면 로그인 화면으로 보내고 참을 준다 */
  endIfRefused(error: unknown): boolean;
}

const EMPTY: PaperExchangeView = { picked: [], isIdChecked: false, isSending: false };
const REFUSAL_TEXT: Record<string, string> = {
  'booker-not-matched': '예매번호, 이름, 휴대폰 번호 가운데 맞지 않는 것이 있습니다. 예매 확인 메일이나 알림을 함께 봐 주세요',
  'booker-check-limited': '여러 번 틀려 10분 동안 찾을 수 없습니다. 현장 책임자에게 알려 주세요',
  'paper-exchange-not-available': '그 사이 상태가 바뀐 표가 있어 바꾸지 않았습니다. 목록을 보고 다시 골라 주세요',
};
const LOST_ANSWER = '서버의 답을 받지 못했습니다. 지금 상태를 다시 읽었습니다. 목록을 보고 이어 가 주세요';
const NO_ANSWER = '서버의 답을 받지 못했습니다. 연결을 확인하고 다시 찾아 주세요';

/** 보내기 전에 알 수 있는 잘못. 없으면 undefined */
export function bookerInputErrorOf({ bookingNumber, name, phoneLast4 }: BookerInput): string | undefined {
  if (!/^\d{13}$/.test(bookingNumber.replace(/[\s-]/g, ''))) return '예매번호 숫자 13자리를 넣어 주세요';
  if (name.trim() === '') return '신분증에 적힌 이름을 넣어 주세요';
  return /^\d{4}$/.test(phoneLast4.trim()) ? undefined : '휴대폰 번호 뒤 네 자리를 넣어 주세요';
}

export class PaperExchangeDesk {
  readonly #d: PaperExchangeDeskDeps;
  #view: PaperExchangeView = EMPTY;
  #booker: BookerClaim | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(d: PaperExchangeDeskDeps) {
    this.#d = d;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };
  snapshot = (): PaperExchangeView => this.#view;

  /** 찾으면 바꿀 수 있는 표를 모두 골라 둔다. 신분증 확인은 손님마다 새로 받는다 */
  find = async (input: BookerInput): Promise<void> => {
    const problem = bookerInputErrorOf(input);
    if (problem) return this.#set({ notice: { tone: 'danger', text: problem } });
    if (this.#view.isSending) return;
    this.#booker = { bookingNumber: input.bookingNumber.replace(/[\s-]/g, ''), name: input.name.trim(), phoneLast4: input.phoneLast4.trim() };
    this.#view = { ...EMPTY, isSending: true };
    this.#emit();
    try {
      await this.#read();
      this.#set({ isSending: false });
    } catch (error) {
      if (this.#d.endIfRefused(error)) return;
      this.#booker = undefined;
      this.#set({ isSending: false, notice: failureNoticeOf(error, NO_ANSWER) });
    }
  };

  togglePick = (ticketId: string): void => {
    const { picked } = this.#view;
    this.#set({ picked: picked.includes(ticketId) ? picked.filter((id) => id !== ticketId) : [...picked, ticketId] });
  };
  checkId = (isIdChecked: boolean): void => this.#set({ isIdChecked });

  /** 고른 표를 종이로 바꾸고 바로 인쇄한다 */
  exchange = (): Promise<void> => this.#paper(this.#view.picked);
  /** 이미 준 종이를 못 쓰게 하고 새 종이를 인쇄한다(현장 책임자) */
  reissue = (ticketId: string, reason: TicketReissueReason): Promise<void> => this.#paper([ticketId], reason);

  /** 답을 잃었으면 표를 남겨 다시 확인하게 한다 */
  confirmPrinted = async (): Promise<void> => {
    const { printing } = this.#view;
    if (!printing) return;
    await this.#send(async () => {
      await this.#d.api.confirmExchangedPrint(printing.tickets.map((t) => t.ticketId));
      this.closePrinting();
    }, '표를 건네주세요');
  };
  closePrinting = (): void => this.#set({ printing: undefined });

  /** 다음 손님을 받는다. 앞 손님의 정보를 지운다 */
  reset = (): void => {
    this.#booker = undefined;
    this.#view = EMPTY;
    this.#emit();
  };

  async #paper(ticketIds: readonly string[], reissueReason?: TicketReissueReason): Promise<void> {
    const booker = this.#booker;
    if (!booker || ticketIds.length === 0 || !this.#view.isIdChecked) return;
    await this.#send(async () => {
      // 공연 이름과 시작 시각이 있어야 표를 찍는다. 못 읽으면 휴대폰 QR을 못 쓰게 하기 전에 멈춘다
      const office = await this.#d.api.boxOffice(this.#d.eventId);
      const tickets = await this.#d.api.exchangeForPaper({ booker, ticketIds, idempotencyKey: this.#d.newKey(), ...(reissueReason === undefined ? {} : { reissueReason }) });
      this.#set({ printing: { office, tickets } });
    });
  }

  /** 한 번에 하나만 보낸다. 끝나면 다시 찾아 서버의 상태로 맞춘다 */
  async #send(call: () => Promise<void>, done?: string): Promise<void> {
    if (this.#view.isSending) return;
    this.#set({ isSending: true, notice: undefined });
    let notice: PaperExchangeView['notice'] = done === undefined ? undefined : { tone: 'success', text: done };
    try {
      await call();
    } catch (error) {
      if (this.#d.endIfRefused(error)) return;
      notice = failureNoticeOf(error, LOST_ANSWER);
    }
    await this.#read().catch(() => undefined);
    this.#set({ isSending: false, notice });
  }

  async #read(): Promise<void> {
    const booker = this.#booker;
    if (!booker) return;
    const tickets = await this.#d.api.findBooking(booker);
    // 읽는 사이 다음 손님으로 넘어갔으면 버린다
    if (this.#booker === booker) this.#set({ tickets, picked: tickets.filter((t) => t.state === 'READY' || t.state === 'PRINTING').map((t) => t.ticketId) });
  }

  #set(patch: Partial<PaperExchangeView>): void {
    this.#view = { ...this.#view, ...patch };
    this.#emit();
  }
  #emit(): void {
    for (const fn of this.#listeners) fn();
  }
}

/** 서버가 분명히 거절했는가. 5xx와 끊김은 처리됐는지 알 수 없다 */
function failureNoticeOf(error: unknown, lost: string): NonNullable<PaperExchangeView['notice']> {
  if (!(error instanceof ScannerApiError) || error.status >= 500) return { tone: 'warning', text: lost };
  return { tone: 'danger', text: REFUSAL_TEXT[error.type] ?? error.title };
}
