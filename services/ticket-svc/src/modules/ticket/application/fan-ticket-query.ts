// 팬 조회(SCR-066, F-06-5)의 티켓·양도 읽기 유스케이스. 부르는 쪽은 ops-svc뿐이다.
// 티켓은 지금 보유자 계정 묶음으로 찾고, 양도는 보낸·받은 양쪽을 함께 본다. 상대 닉네임은 identity에서 받아 가린다.
// 입장 코드·티켓 키·서명은 이 경로에 없다(openapi OpsFanTicket).
import type { MemberCodeDirectory } from '../domain/transfer-ports.js';
import { maskNickname, type FanPageQuery, type FanTicketPage, type FanTicketReads, type FanTransferPage } from '../domain/fan-ticket-query.js';

export interface FanTicketQueryDeps {
  readonly reads: FanTicketReads;
  readonly directory?: MemberCodeDirectory;
}

export class FanTicketQuery {
  constructor(private readonly d: FanTicketQueryDeps) {}

  /** 계정 묶음이 지금 보유한 티켓 한 쪽. 읽기만 하고, 없는 계정 묶음이면 빈 쪽이다 */
  async tickets(accountIds: readonly string[], q: FanPageQuery): Promise<FanTicketPage> {
    return this.d.reads.listTickets(accountIds, q);
  }

  /**
   * 계정 묶음이 보냈거나 받은 양도 한 쪽. 상대 계정 ID로 닉네임을 한 번에 찾아 가리고,
   * identity를 못 부르면 목록은 그대로 주되 닉네임 칸만 비운다(목록 자체를 막지 않는다).
   */
  async transfers(accountIds: readonly string[], q: FanPageQuery): Promise<FanTransferPage> {
    const page = await this.d.reads.listTransfers(accountIds, q);
    if (page.items.length === 0 || !this.d.directory?.resolveNicknames) return page;
    const ids = [...new Set(page.items.map((i) => i.counterpartAccountId))];
    let nicknames: ReadonlyMap<string, string>;
    try {
      nicknames = await this.d.directory.resolveNicknames(ids);
    } catch {
      // 한 건의 닉네임을 못 찾아도 목록 자체는 준다(빈 값). 원문은 싣지 않는다
      return { ...page, items: page.items.map((i) => ({ ...i, counterpartNicknameMasked: null })) };
    }
    return { ...page, items: page.items.map((i) => ({ ...i, counterpartNicknameMasked: maskNickname(nicknames.get(i.counterpartAccountId)) })) };
  }
}
