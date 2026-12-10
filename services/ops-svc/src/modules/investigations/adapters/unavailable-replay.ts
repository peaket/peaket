// F-04-16 조사 원천 리플레이의 닫힌 대역. 실제 ClickHouse `inv`·inv_reader 조회와 ArrowStream→IPC는 뒤 묶음 몫이다.
// 원천이 조립되지 않았으면 계약의 410 investigation-source-expired로 답한다(화면은 '원천 만료'로 읽는다).
import type { InvestigationReplayRead, InvestigationReplaySource } from '../domain/ports.js';

export class UnavailableInvestigationReplaySource implements InvestigationReplaySource {
  async read(_i: Parameters<InvestigationReplaySource['read']>[0]): Promise<InvestigationReplayRead> {
    return { expired: true };
  }
}
