// 지금 명령 7로 대기실에 걸린 템플릿인가(F-03-5 OPS-410, ADR-0424 결정 4, openapi updateOpsNoticeTemplate 409). 명령 원장을 읽는다.
// 걸린 상태는 승인·보냄·ack·성공·되돌림 승인 대기다. FAILED는 넣지 않는다(실패한 명령이 템플릿을 영영 잠그지 않게.
// 걸린 글은 접수 때 고정한 사본이라 템플릿을 고쳐도 바뀌지 않는다). REVERTED·REJECTED·AUTO_EXPIRED도 걸린 것이 아니다.
import type { CommandState, CommandStore } from '../../commands/index.js';
import type { NoticeTemplateUsage } from '../domain/ports.js';

const LIVE_STATES: readonly CommandState[] = ['APPROVED', 'DISPATCHED', 'ACKED', 'SUCCEEDED', 'REVERT_PENDING'];
const PAGE = 100;

export class CommandLedgerNoticeUsage implements NoticeTemplateUsage {
  constructor(private readonly commands: Pick<CommandStore, 'list'>) {}

  /** 그 템플릿 ID를 쓴 명령 7이 걸린 상태로 하나라도 있으면 참. 원장을 읽지 못하면 던진다 */
  async inUse(slug: string): Promise<boolean> {
    let cursor: string | undefined;
    do {
      const page = await this.commands.list({ type: 'LOBBY_BANNER', states: LIVE_STATES, limit: PAGE, ...(cursor !== undefined ? { cursor } : {}) });
      if (page.items.some((c) => c.params.templateId === slug)) return true;
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    return false;
  }
}
