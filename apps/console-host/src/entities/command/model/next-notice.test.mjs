// 대기실 공지의 다음 안내 시각 선택지(명령 7, C-T80, ADR-0709). 서버가 받는 범위(5분 단위, 지금보다 늦고 3시간 이하) 안이어야 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { register } from 'node:module';

register('../../../pages/dashboard/ui/board.test.resolve.mjs', import.meta.url);

test('C-T80 ⑨ 선택지는 모두 5분 단위의 앞날이고 3시간을 넘지 않으며, 한국 시각으로 보인다', async () => {
  const { nextNoticeChoices } = await import('./next-notice.ts');
  for (const nowMs of [Date.parse('2026-12-31T11:00:00.000Z'), Date.parse('2026-12-31T11:04:59.999Z')]) {
    for (const { at } of nextNoticeChoices(nowMs)) {
      const atMs = Date.parse(at);
      assert.equal(atMs % 300_000, 0);
      assert.ok(atMs > nowMs && atMs <= nowMs + 3 * 3_600_000, at);
    }
  }
  assert.equal(nextNoticeChoices(Date.parse('2026-12-31T11:02:00.000Z'))[1].label, '20:25 (약 20분 뒤)');
});
