// 초대권을 뽑아 주는 창구의 상태와 서버를 부르는 차례(ADR-0712). React를 모르므로 훅이 구독한다.
// - 표의 QR 글자는 뽑는 동안만 메모리에 두고, 저장하거나 기록하지 않는다.
// - 답을 잃으면 실패라고 말하지 않고 다시 읽어 지금 상태를 보인다.
import { type BoxOfficeInfo, type PaperTicket, type ScannerApi, ScannerApiError, type ScannerInvitation, type TicketReissueReason } from '../../../shared/api/client.ts';

export type InvitationApi = Pick<ScannerApi, 'boxOffice' | 'invitations' | 'invitationTickets' | 'confirmInvitationPrint' | 'reissueInvitation'>;

export interface InvitationDeskView {
  state: 'loading' | 'ready' | 'failed';
  /** 표에 찍을 공연 이름과 시작 시각 */
  office?: BoxOfficeInfo;
  items: readonly ScannerInvitation[];
  /** 지금 뽑는 표. 다 뽑았다고 확인하면 지운다 */
  printing?: { invitationId: string; tickets: readonly PaperTicket[] };
  isSending: boolean;
  notice?: { tone: 'success' | 'warning' | 'danger'; text: string };
}

export interface InvitationDeskDeps {
  api: InvitationApi;
  eventId: string;
  /** 서버가 끝낸 세션이면 로그인 화면으로 보내고 참을 준다 */
  endIfRefused(error: unknown): boolean;
}

const LOST_ANSWER = '서버의 답을 받지 못했습니다. 지금 상태를 다시 읽었습니다. 목록을 보고 이어 가 주세요';
const CHANGED = '이 초대권은 지금 표를 뽑을 수 없습니다. 이미 드렸거나, 거뒀거나, 입장한 표입니다';

function failureNoticeOf(error: unknown): NonNullable<InvitationDeskView['notice']> {
  const isRefusal = error instanceof ScannerApiError && error.status < 500;
  if (!isRefusal) return { tone: 'warning', text: LOST_ANSWER };
  return { tone: 'danger', text: error.type === 'invitation-state-conflict' || error.type === 'not-found' ? CHANGED : error.title };
}

export class InvitationDesk {
  readonly #d: InvitationDeskDeps;
  #view: InvitationDeskView = { state: 'loading', items: [], isSending: false };
  readonly #listeners = new Set<() => void>();
  /** 다시 읽기의 차례. 늦게 온 앞의 답을 버린다 */
  #readNo = 0;

  constructor(d: InvitationDeskDeps) {
    this.#d = d;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };
  snapshot = (): InvitationDeskView => this.#view;

  /** 실패하면 앞의 값을 남긴다 */
  refresh = async (): Promise<void> => {
    const no = ++this.#readNo;
    try {
      const [office, items] = await Promise.all([this.#d.api.boxOffice(this.#d.eventId), this.#d.api.invitations()]);
      if (no === this.#readNo) this.#set({ state: 'ready', office, items });
    } catch (error) {
      if (no !== this.#readNo || this.#d.endIfRefused(error)) return;
      if (this.#view.state !== 'ready') this.#set({ state: 'failed' });
    }
  };

  print = (invitationId: string): Promise<void> => this.#send(async () => this.#set({ printing: { invitationId, tickets: await this.#d.api.invitationTickets(invitationId) } }));

  /** 옛 표를 무효로 하고 새 표를 바로 인쇄한다(현장 책임자) */
  reissue = (invitationId: string, reason: TicketReissueReason): Promise<void> =>
    this.#send(async () => this.#set({ printing: { invitationId, tickets: await this.#d.api.reissueInvitation(invitationId, reason) } }), '옛 표를 무효로 했습니다. 새 표를 인쇄해 주세요');

  /** 답을 잃었으면 표를 남겨 다시 확인하게 한다 */
  confirmPrinted = async (): Promise<void> => {
    const { printing } = this.#view;
    if (!printing) return;
    await this.#send(async () => {
      await this.#d.api.confirmInvitationPrint(printing.invitationId);
      this.closePrinting();
    }, '표를 건네주세요');
  };

  closePrinting = (): void => this.#set({ printing: undefined });

  /** 한 번에 하나만 보낸다. 끝나면 언제나 다시 읽어 서버의 상태로 맞춘다 */
  async #send(call: () => Promise<void>, done?: string): Promise<void> {
    if (this.#view.isSending) return;
    this.#set({ isSending: true, notice: undefined });
    let notice: InvitationDeskView['notice'] = done === undefined ? undefined : { tone: 'success', text: done };
    try {
      await call();
    } catch (error) {
      if (this.#d.endIfRefused(error)) return;
      notice = failureNoticeOf(error);
    }
    await this.refresh();
    this.#set({ isSending: false, notice });
  }

  #set(patch: Partial<InvitationDeskView>): void {
    this.#view = { ...this.#view, ...patch };
    for (const fn of this.#listeners) fn();
  }
}
