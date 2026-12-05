// 메모리 홈 구성 저장소(F-03-5 OPS-410). 단위 시험과 local 메모리 조립이 쓴다. 한 행뿐이다.
import { HOME_LAYOUT_ID, type HomeLayoutRecord } from '../domain/home-layout.js';
import type { HomeLayoutStore } from '../domain/ports.js';

const copy = (r: HomeLayoutRecord): HomeLayoutRecord => ({
  ...r,
  banners: r.banners.map((b) => ({ ...b })),
  themes: r.themes.map((t) => ({ ...t, productionIds: [...t.productionIds] })),
});

export class MemoryHomeLayoutStore implements HomeLayoutStore {
  /** 시험이 저장 값을 들여다본다. 운영 조립은 Drizzle 저장소를 쓴다 */
  record: HomeLayoutRecord | undefined;

  async get(): Promise<HomeLayoutRecord | undefined> {
    return this.record ? copy(this.record) : undefined;
  }

  async save(next: HomeLayoutRecord, expectedVersion: number): Promise<boolean> {
    const currentVersion = this.record?.version ?? 0;
    if (currentVersion !== expectedVersion) return false;
    if (next.id !== HOME_LAYOUT_ID) return false;
    this.record = copy(next);
    return true;
  }

  async revert(rejectedVersion: number, previous: HomeLayoutRecord | undefined): Promise<boolean> {
    if (this.record?.version !== rejectedVersion) return false;
    this.record = previous ? copy(previous) : undefined;
    return true;
  }
}
