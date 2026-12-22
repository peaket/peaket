// 호출 마감을 5초로 늘린 좌석 Redis 연결. 바쁜 PC·CI에서 기본 마감 100ms(REDIS_CALL_DEADLINE_MS)를 넘기면 그 시험이 만들지 않은 503·경고가 섞인다.
// 마감 자체를 보는 시험에는 쓰지 않는다.
import type { CallOptions, HotRedis } from '@peaket/platform';

export const patient = (r: HotRedis): HotRedis => ({
  command: (args: string[], o?: CallOptions) => r.command(args, { ...o, deadlineMs: 5_000 }),
  sendCommand: (args) => r.command(args, { key: args[1], deadlineMs: 5_000 }),
  evalScript: (script, keys, args, o) => r.evalScript(script, keys, args, { ...o, deadlineMs: 5_000 }),
  close: () => r.close(),
});
