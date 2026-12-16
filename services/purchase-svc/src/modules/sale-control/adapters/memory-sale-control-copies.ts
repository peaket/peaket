// 시험용 메모리 사본. 실제 어댑터(redis-sale-control-copies)와 같은 값·같은 비교 규칙을 남긴다.
import type { SaleControlCopies } from '../domain/ports.js';
import type { SaleControl } from '../domain/sale-control.js';

export class MemorySaleControlCopies implements SaleControlCopies {
  readonly written = new Map<string, Record<string, string>>();
  /** 회차 목록 s:ctl:events(전체 범위 사본을 쓸 회차) */
  readonly events = new Set<string>();

  /** 실제 Lua와 같은 규칙: 사본의 rev 칸보다 큰 판일 때만 쓰고, 같은 판은 멱등 재작성으로 허용한다(낡은 판은 아무 칸도 건드리지 않는다) */
  async write(c: Pick<SaleControl, 'eventId' | 'suspended' | 'revision' | 'commandId' | 'suspensionRef'>): Promise<void> {
    const cur = this.written.get(c.eventId) ?? {};
    if (c.revision < Number(cur.rev ?? '0')) return;
    const fields: Record<string, string> = { suspended: c.suspended ? '1' : '0', rev: String(c.revision), cmd: c.commandId ?? '' };
    if (c.suspensionRef !== undefined) fields.suspRef = c.suspensionRef;
    this.written.set(c.eventId, { ...cur, ...fields });
  }

  /** 회차 정지 사본(paused 칸)을 쓴다. 저장한 pausedRev보다 클 때만 쓰고, 바꿨으면 새 판·아니면 저장돼 있던 판을 돌려준다(같은 판 재작성은 멱등) */
  async writePause(c: { eventId: string; paused: boolean; revision: number; commandId?: string }): Promise<number> {
    const cur = this.written.get(c.eventId) ?? {};
    const rev = Number(cur.pausedRev ?? '0');
    if (c.revision <= rev) return rev;
    this.written.set(c.eventId, { ...cur, paused: c.paused ? '1' : '0', pausedRev: String(c.revision), pausedCmd: c.commandId ?? '' });
    return c.revision;
  }

  /** 전체 정지 사본(allPaused 칸)을 회차마다 같은 판 규칙으로 쓴다. 이번에 바꾼 회차 수를 돌려준다 */
  async writePlatformPause(c: { paused: boolean; revision: number; commandId?: string }): Promise<number> {
    let n = 0;
    for (const eventId of this.events) {
      const cur = this.written.get(eventId) ?? {};
      if (c.revision <= Number(cur.allRev ?? '0')) continue;
      this.written.set(eventId, { ...cur, allPaused: c.paused ? '1' : '0', allRev: String(c.revision), allCmd: c.commandId ?? '' });
      n += 1;
    }
    return n;
  }
}
