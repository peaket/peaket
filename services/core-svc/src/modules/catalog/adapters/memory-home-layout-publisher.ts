// 어댑터: 메모리 홈 구성 게시 저장소(시험·로컬). 저장·판매 승인·배너 이미지 원장을 한 객체로 둔다.
// 시험은 approvedIds에 승인 공연을, imageKeys에 ACCEPTED 배너 이미지(이미지 ID→공개 파생본 키)를 넣는다.
import type { HomeLayoutWrite } from '../domain/home-layout.js';
import type { HomeBannerImages, HomeLayoutProductionApprovals, HomeLayoutStore } from '../domain/home-ports.js';

export class MemoryHomeLayoutPublisher implements HomeLayoutStore, HomeLayoutProductionApprovals, HomeBannerImages {
  /** 판매 승인된 공연 ID */
  readonly approvedIds = new Set<string>();
  /** ACCEPTED HOME_BANNER 이미지 ID → 공개 파생본 키 */
  readonly imageKeys = new Map<string, string>();
  /** 마지막으로 저장한 행(시험이 교체를 본다) */
  layout: { version: number; banners: HomeLayoutWrite['banners']; themes: HomeLayoutWrite['themes']; actedBy: string; now: Date } | undefined;

  async approved(productionIds: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(productionIds.filter((id) => this.approvedIds.has(id)));
  }

  async accepted(imageIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return new Map(imageIds.flatMap((id) => {
      const key = this.imageKeys.get(id);
      return key === undefined ? [] : [[id, key] as const];
    }));
  }

  async replace(input: HomeLayoutWrite): Promise<void> {
    this.layout = {
      version: input.version,
      banners: input.banners.map((b) => ({ ...b, displayFrom: new Date(b.displayFrom), displayUntil: new Date(b.displayUntil) })),
      themes: input.themes.map((t) => ({ ...t, productionIds: [...t.productionIds], displayFrom: new Date(t.displayFrom), displayUntil: new Date(t.displayUntil) })),
      actedBy: input.actedBy,
      now: new Date(input.now),
    };
  }
}
