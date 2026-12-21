// 시험 공용: 메모리 카탈로그에 공연 이미지 행을 넣는다(WI-11, ADR-0507 결정 4).
// 판매 승인 요청이 세는 이미지는 공연 이미지 올리기가 쓰는 행(MemoryCatalogRepository.images)과 같은 것이다. 시험만의 다른 칸을 두지 않는다.
import { randomUUID } from 'node:crypto';
import type { MemoryCatalogRepository } from '../src/modules/catalog/index.js';

/** 포스터·상세 이미지를 장수만큼 넣고 그 이미지 ID를 돌려준다. 기본은 승인 요청에 필요한 최소(포스터 1·상세 1)다 */
export function seedImages(repo: MemoryCatalogRepository, productionId: string, o: { poster?: number; detail?: number } = {}): { posters: string[]; details: string[] } {
  const promoterId = repo.productions.get(productionId)?.promoterId;
  if (promoterId === undefined) throw new Error(`이미지를 넣을 공연이 없다: ${productionId}`);
  const at = new Date('2026-11-01T00:00:00.000Z');
  const put = (kind: 'POSTER' | 'DETAIL', order: number): string => {
    const id = randomUUID();
    repo.images.set(id, { id, productionId, promoterId, kind, alt: `${kind} ${order}`, order, width: 1200, height: 1600, version: 1, createdAt: at, updatedAt: at });
    return id;
  };
  return {
    posters: Array.from({ length: o.poster ?? 1 }, (_, i) => put('POSTER', i)),
    details: Array.from({ length: o.detail ?? 1 }, (_, i) => put('DETAIL', i)),
  };
}
