// 도착 시각 칸의 순서 재기(Q-T16, ADR-0724). 단위 시험(가짜 시계)과 통합 시험(실제 Valkey)이 같은 도착 무늬와 같은 셈을 쓴다.
import { ARRIVAL_SLOT_MS } from '../src/modules/entry/domain/queue.js';

/** 먼저 온 칸인데 더 뒤 칸의 누군가보다 뒤 번호를 받은 사람의 수 */
export function lostOrder(people: readonly { slot: number; seq: number }[]): number {
  const bySlot = new Map<number, number[]>();
  for (const p of people) bySlot.set(p.slot, [...(bySlot.get(p.slot) ?? []), p.seq]);
  let lost = 0;
  let firstOfLater = Infinity;
  for (const slot of [...bySlot.keys()].sort((a, b) => b - a)) {
    const seqs = bySlot.get(slot)!;
    lost += seqs.filter((seq) => seq > firstOfLater).length;
    firstOfLater = Math.min(firstOfLater, ...seqs);
  }
  return lost;
}

/** 초당 perSec명이 고르게 섞여 들어와(포아송) 화면과 같은 0~15초의 정수 초 뒤에 다시 요청한다. 다시 요청한 차례로 돌려준다. 같은 씨앗이면 같은 무늬다 */
export function arrivals(perSec: number, seconds: number, startMs: number, seed = 12345): { at: number; slot: number }[] {
  let x = seed;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const out: { at: number; slot: number }[] = [];
  for (let t = 0; ; ) {
    t += (-Math.log(1 - rnd()) * 1000) / perSec;
    if (t >= seconds * 1000) break;
    out.push({ at: startMs + t + Math.floor(rnd() * 16) * 1000 + rnd() * 50, slot: Math.floor((startMs + t) / ARRIVAL_SLOT_MS) });
  }
  return out.sort((a, b) => a.at - b.at);
}
