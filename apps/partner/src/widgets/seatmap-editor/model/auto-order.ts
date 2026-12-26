// 에디터가 보이는 자동 배정 차례(ADR-0608 결정 4). 점수는 실제 배정(purchase-svc)과 같은 함수가 매긴다.
import { type OrderPoint, seatScorer, stageCenterOf } from '@peaket/validation/auto-order';
import { type EditorDoc, seatTier } from '../../../entities/seatmap/index.ts';

/** 색으로 나누는 단계 수. 0이 가장 먼저 나가는 5분의 1이다 */
export const ORDER_LEVELS = 5;

/** 실제로 쓰는 기준점. 무대도 없고 옮기지도 않았으면 undefined이고, 구역 차례대로 나간다 */
export const focusOf = (doc: EditorDoc): OrderPoint | undefined => doc.autoAssignFocus ?? stageCenterOf(doc.stage);

/**
 * 좌석마다 그 등급 안에서 몇 번째 단계로 나가는지. 자동 배정은 등급을 먼저 고르므로 등급끼리는 견주지 않는다.
 * 판매 제외석과 휠체어석(따로 배정한다)은 넣지 않는다. 연석은 자리들의 평균으로 고르므로 이 단계와 조금 다를 수 있다
 */
export function autoOrderOf(doc: EditorDoc): Map<string, number> {
  const levels = new Map<string, number>();
  const focus = focusOf(doc);
  if (!focus) return levels;
  const sections = doc.order.map((id) => doc.sections[id]!);
  const score = seatScorer(sections.flatMap((s) => s.seats), focus);
  const byTier = new Map<string | undefined, { seatId: string; score: number }[]>();
  for (const section of sections) {
    for (const seat of section.seats) {
      if (seat.unavailable || seat.wheelchair) continue;
      const tier = seatTier(section, seat);
      const scored = { seatId: seat.seatId, score: score(seat) };
      const list = byTier.get(tier);
      if (list) list.push(scored);
      else byTier.set(tier, [scored]);
    }
  }
  for (const list of byTier.values()) {
    list.sort((a, b) => a.score - b.score);
    list.forEach((x, i) => levels.set(x.seatId, Math.floor((i * ORDER_LEVELS) / list.length)));
  }
  return levels;
}
