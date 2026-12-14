// 순수 선착순 회차(로비 셔플도 묶음도 끔)의 일정 읽기: 리더 쪽(ADR-0459 결정 6, ADR-0118 결정 2, docs/data.md §3 '회차 일정 사본').
// 같은 값 표를 queue-svc의 test/plain-fifo-schedule.test.ts도 쓴다. 두 서비스가 같은 회차를 다르게 읽으면 번호만 나가고 전진이 없다.
import type { HotRedis } from '@peaket/platform';
import { expect, test } from 'vitest';
import { keys, RedisLeaderStore } from '../src/modules/leader/adapters/redis-leader-store.js';

const E = 'evt-plain';
const CFG: Record<string, string> = { opensAtMs: '1794000000000', startsAtMs: '1794700000000', lobbyShuffle: '0', openBatch: '0', rev: '1' };

function redisWith(cfg: Record<string, string>): HotRedis {
  return {
    command: async (args) => {
      if (args[0] === 'HGETALL' && args[1] === keys.cfg(E)) return Object.entries(cfg).flat();
      if (args[0] === 'HMGET' && args[1] === keys.shuffle(E)) return [null, null];
      throw new Error(`생각하지 않은 명령: ${args.join(' ')}`);
    },
    evalScript: async () => null,
    sendCommand: async () => null,
    close: async () => {},
  };
}
const read = (cfg: Record<string, string>, o?: { plainFifo?: boolean }) => (o ? new RedisLeaderStore(redisWith(cfg), undefined, o) : new RedisLeaderStore(redisWith(cfg))).schedule(E);
const without = (name: string): Record<string, string> => Object.fromEntries(Object.entries(CFG).filter(([k]) => k !== name));

test('MSR-040 ⑬ 리더는 시험 값이 있을 때만 둘 다 끈 회차를 읽는다', async () => {
  expect(await read(CFG)).toBeNull();
  expect(await read(CFG, {})).toBeNull();
  expect(await read(CFG, { plainFifo: false })).toBeNull();
  expect(await read(CFG, { plainFifo: true })).toEqual({ opensAtMs: 1_794_000_000_000, startsAtMs: 1_794_700_000_000, lobbyShuffle: false, openBatch: false });
  // 운영이 받는 세 조합은 시험 값과 상관없이 같다
  for (const [lobby, batch] of [['1', '1'], ['1', '0'], ['0', '1']] as const) {
    const cfg = { ...CFG, lobbyShuffle: lobby, openBatch: batch };
    const want = { opensAtMs: 1_794_000_000_000, startsAtMs: 1_794_700_000_000, lobbyShuffle: lobby === '1', openBatch: batch === '1' };
    expect(await read(cfg), `${lobby}/${batch}`).toEqual(want);
    expect(await read(cfg, { plainFifo: true }), `${lobby}/${batch} 켬`).toEqual(want);
  }
});

test('MSR-040 ⑬ 리더는 시험 값을 켜도 틀린 일정을 받지 않는다', async () => {
  const bad: Record<string, Record<string, string>> = {
    'opensAtMs 없음': without('opensAtMs'),
    'startsAtMs 없음': without('startsAtMs'),
    'lobbyShuffle 없음': without('lobbyShuffle'),
    'openBatch 없음': without('openBatch'),
    'lobbyShuffle 2': { ...CFG, lobbyShuffle: '2' },
    'openBatch 2': { ...CFG, openBatch: '2' },
    'lobbyShuffle 빈 글자': { ...CFG, lobbyShuffle: '' },
    'openBatch true': { ...CFG, openBatch: 'true' },
    'opensAtMs 글자': { ...CFG, opensAtMs: 'soon' },
    '구간 길이 0': { ...CFG, batchWindowMs: '0' },
    '구간 길이 60,001': { ...CFG, batchWindowMs: '60001' },
    '빈 사본': {},
  };
  for (const [name, cfg] of Object.entries(bad)) expect(await read(cfg, { plainFifo: true }), name).toBeNull();
  // 구간 길이의 양쪽 끝은 받는다
  for (const ms of ['1', '60000']) expect(await read({ ...CFG, batchWindowMs: ms }, { plainFifo: true }), ms).toMatchObject({ batchWindowMs: Number(ms) });
});
