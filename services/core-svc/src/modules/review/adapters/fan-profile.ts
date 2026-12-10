// 시험용 팬 프로필과 조립하지 않았을 때의 대역. 시험이 계정별 닉네임을 넣는다.
// 운영은 GrpcFanProfile(identity BatchGetNicknames, ADR-0402)이고, 그것을 넣지 않은 조립은 작성자가 늘 '***'다.
import type { FanProfile } from '../domain/ports.js';

export class MemoryFanProfile implements FanProfile {
  readonly nicknames = new Map<string, string>();
  async nickname(accountId: string): Promise<string | undefined> {
    return this.nicknames.get(accountId);
  }
}

export class UnavailableFanProfile implements FanProfile {
  async nickname(): Promise<undefined> {
    return undefined;
  }
}
