// 연구 갈래 실버 원천의 닫힌 대역. 자격이나 좌석맵 판 폴더가 없을 때 쓴다(silver-wiring.ts).
import type { ResearchColumn } from '../domain/research-export.js';
import type { ResearchSilverSource } from '../domain/ports.js';

export class UnavailableResearchSilverSource implements ResearchSilverSource {
  async build(_i: { eventId: string; fromMs: number; toMs: number }): Promise<{
    bytes: Uint8Array;
    rowCount: number;
    columns: readonly ResearchColumn[];
  }> {
    throw new Error('research-silver-unavailable');
  }
}
