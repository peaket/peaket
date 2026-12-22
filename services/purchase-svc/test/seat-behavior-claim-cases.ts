// 좌석 화면 행동 요약 표시의 계약 사례(PurchaseSessionStore.claimSeatBehavior, docs/features/seat-hold.md §3 '좌석 화면 행동 요약', ADR-0249 결정 6, docs/data.md §3 s:session:{jti}의 bs 칸).
// 메모리 저장소(test/purchase-session.test.ts)와 실제 Valkey 8.1 Lua(test-int/purchase-session.int.test.ts, 노드 하나짜리 클러스터 모드 포함)에 똑같이 돈다.
// 홀드 좌석 목록과 첫 홀드 표시는 구매 세션 저장소의 일이 아니다: 홀드 Lua가 회차 슬롯의 s:{event:E}:holds:{jti}에 좌석과 함께 쓴다(ADR-0512, 사례는 test/hold-cases.ts).
import { expect, test } from 'vitest';
import { newJti, openInput, type SessionHarness } from './purchase-session-cases.js';

async function opened(h: SessionHarness): Promise<string> {
  const jti = newJti();
  expect((await h.store.open(openInput(h, jti))).kind).toBe('CREATED');
  return jti;
}

export function sessionBehaviorCases(make: () => Promise<SessionHarness> | SessionHarness): void {
  test('[B-T19] claimSeatBehavior는_처음한번만true이고_세션이없으면null이며_다른세션과나뉜다', async () => {
    const h = await make();
    const a1 = await opened(h);
    const a2 = await opened(h);
    expect(await h.store.claimSeatBehavior(a1)).toBe(true);
    expect(await h.store.claimSeatBehavior(a1)).toBe(false);
    expect(await h.store.claimSeatBehavior(a2)).toBe(true);
    expect(await h.store.claimSeatBehavior(newJti())).toBeNull();
  });
}
