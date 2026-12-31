// 순수 선착순 회차(로비 셔플도 묶음도 끔)의 일정 읽기: 진입 쪽(ADR-0459 결정 6, ADR-0118 결정 2, docs/data.md §3 '회차 일정 사본').
// 같은 값 표를 admission-ctrl의 test/plain-fifo-leader.test.ts도 쓴다. 두 서비스가 같은 회차를 다르게 읽으면 번호만 나가고 전진이 없다.
import { fakeClock, type HotRedis } from '@peaket/platform';
import { expect, test } from 'vitest';
import { parseSchedule, RedisEventSchedules } from '../src/modules/entry/adapters/redis-event-schedules.js';

const CFG: Record<string, string> = { opensAtMs: '1794000000000', startsAtMs: '1794700000000', lobbyShuffle: '0', openBatch: '0', rev: '1' };
const PLAIN = { opensAtMs: 1_794_000_000_000, startsAtMs: 1_794_700_000_000, lobbyShuffle: false, openBatch: false, eligibility: { kind: 'NONE' } };
const without = (name: string): Record<string, string> => Object.fromEntries(Object.entries(CFG).filter(([k]) => k !== name));

test('XO-T8 ③ 일정 사본의 두 시각이 모두 맞을 때만 추가 오픈의 멈춤 구간으로 읽는다. 틀리면 그 칸만 버리고 대기열은 연다(ADR-0707)', () => {
  const read = (over: Record<string, string>) => parseSchedule({ ...CFG, openBatch: '1', ...over })!.extraOpen;
  expect(read({ extraOpenAtMs: '1794600000000', extraOpenHoldFromMs: '1794597300000' })).toEqual({ holdFromMs: 1_794_597_300_000, opensAtMs: 1_794_600_000_000 });
  const broken: Record<string, string>[] = [{}, { extraOpenAtMs: '0', extraOpenHoldFromMs: '0' }, { extraOpenAtMs: '1794600000000' }, { extraOpenAtMs: 'x', extraOpenHoldFromMs: '1' }, { extraOpenAtMs: '1', extraOpenHoldFromMs: '2' }];
  for (const over of broken) expect(read(over), JSON.stringify(over)).toBeUndefined();
});

test('MSR-040 ⑬ 진입은 시험 값이 있을 때만 둘 다 끈 회차를 읽는다', () => {
  expect(parseSchedule(CFG)).toBeNull();
  expect(parseSchedule(CFG, {})).toBeNull();
  expect(parseSchedule(CFG, { plainFifo: false })).toBeNull();
  expect(parseSchedule(CFG, { plainFifo: true })).toEqual(PLAIN);
  // 운영이 받는 세 조합은 시험 값과 상관없이 같다
  for (const [lobby, batch] of [['1', '1'], ['1', '0'], ['0', '1']] as const) {
    const cfg = { ...CFG, lobbyShuffle: lobby, openBatch: batch };
    const want = { ...PLAIN, lobbyShuffle: lobby === '1', openBatch: batch === '1' };
    expect(parseSchedule(cfg), `${lobby}/${batch}`).toEqual(want);
    expect(parseSchedule(cfg, { plainFifo: true }), `${lobby}/${batch} 켬`).toEqual(want);
  }
});

test('MSR-040 ⑬ 진입은 시험 값을 켜도 틀린 일정을 받지 않고 판매 자격 설정이 틀리면 막는다', () => {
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
  for (const [name, cfg] of Object.entries(bad)) expect(parseSchedule(cfg, { plainFifo: true }), name).toBeNull();
  for (const ms of ['1', '60000']) expect(parseSchedule({ ...CFG, batchWindowMs: ms }, { plainFifo: true }), ms).toEqual({ ...PLAIN, batchWindowMs: Number(ms) });
  // 열린 쪽으로 열지 않는다(ADR-0265 결정 5·6)
  expect(parseSchedule({ ...CFG, eligGates: '{' }, { plainFifo: true })).toEqual({ ...PLAIN, eligibility: { kind: 'INVALID' } });
});

test('MSR-040 ⑬ 회차 일정 어댑터는 받은 시험 값으로 읽는다', async () => {
  const redis: HotRedis = { command: async () => null, evalScript: async () => Object.entries(CFG).flat(), sendCommand: async () => null, close: async () => {} };
  expect(await new RedisEventSchedules(redis, fakeClock()).get('e')).toBeNull();
  expect(await new RedisEventSchedules(redis, fakeClock(), { plainFifo: false }).get('e')).toBeNull();
  expect(await new RedisEventSchedules(redis, fakeClock(), { plainFifo: true }).get('e')).toEqual(PLAIN);
});
