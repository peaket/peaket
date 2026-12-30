// 관제가 멈춘 동안 오픈·취소표 알림의 새 묶음을 맡지 않는다(명령 9, ADR-0676).
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { BroadcastLoop } from '../src/modules/notify/application/broadcast-sender.js';

test('C-T51 ADR-0676 멈추면 계획도 발송도 하지 않고, 보내는 도중 멈추면 맡은 묶음까지만 보낸다', async () => {
  let paused = true;
  const [planned, sent]: [number[], number[]] = [[], []];
  const loop = new BroadcastLoop({
    clock: fakeClock({ now: 0 }),
    planner: { runOnce: async () => void planned.push(1) } as never,
    sender: {
      runChunk: async () => {
        sent.push(1);
        paused = true;
        return true;
      },
    } as never,
  });
  loop.pauseWhile(() => paused);
  await loop.tick();
  expect([planned, sent]).toEqual([[], []]);
  paused = false;
  await loop.tick();
  expect(planned).toHaveLength(1);
  // 첫 갈래가 묶음 하나를 보낸 뒤 멈춤을 보고 나머지 갈래는 맡지 않는다
  expect(sent).toHaveLength(1);
});
