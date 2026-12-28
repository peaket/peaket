// 호스트 개발 스택이 다시 켜질 때 대기열 Redis에서 무엇을 지우고 무엇을 남기는지(queue-state.mjs) 본다(2026-12-28).
// 받은 대기표는 브라우저에 남으므로, 판매 중인 회차의 순번을 지우면 그 대기표의 차례가 영원히 오지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devContentPlan } from './dev-content.mjs';
import { notYetOpenEventIds, soldOutNoticeCommands, staleQueueKeys } from './queue-state.mjs';

const ON_SALE = 'e0000003-0000-4000-8000-000000000003';
const UPCOMING = 'e0000001-0000-4000-8000-000000000001';
const FROM_SNAPSHOT = '01a28a76-4133-79c8-907b-a2ea4fdb655d';
const PID = 'jGXFItAqAoVzY3K_Li2VcpPWFRrGoSLKNU_r5pilqkQ';

const eventKeys = (e) => ['cfg', 'seq', 'serving', 'leader', 'batch_done', 'notice'].map((k) => `q:{event:${e}}:${k}`);
const personKeys = (e) => [`q:dup:{${PID}}:${e}`, `q:adm:{${PID}}:${e}`];
const PLATFORM = ['q:{admission}:leader', 'q:{admission}:events', 'q:{admission}:ctl'];
const OTHER = [`s:{event:${UPCOMING}}:bitmap`, 'q:fan:{01a28a76-3499-7f5b-b3cb-3a89509883e3}:entries'];
const ALL = [...[ON_SALE, UPCOMING, FROM_SNAPSHOT].flatMap((e) => [...eventKeys(e), ...personKeys(e)]), ...PLATFORM, ...OTHER];

test('LCH-150 dev-stack 대기열 ① 다시 켜기만 하면 이미 오픈한 회차의 순번·사람 키와 리더 세대를 남긴다', () => {
  const stale = staleQueueKeys(ALL, { restored: false, notYetOpen: [UPCOMING] });
  const kept = ALL.filter((k) => !stale.includes(k));
  assert.deepEqual(kept, [
    ...eventKeys(ON_SALE), ...personKeys(ON_SALE),
    `q:{event:${UPCOMING}}:cfg`,
    ...eventKeys(FROM_SNAPSHOT), ...personKeys(FROM_SNAPSHOT),
    ...PLATFORM, ...OTHER,
  ]);
});

test('LCH-150 dev-stack 대기열 ② 켤 때마다 오픈 시각이 뒤로 밀리는 오픈 전 회차는 그 회차의 키만 지운다(cfg는 남긴다)', () => {
  const stale = staleQueueKeys(ALL, { restored: false, notYetOpen: [UPCOMING] });
  assert.deepEqual(stale, [...eventKeys(UPCOMING).filter((k) => !k.endsWith(':cfg')), ...personKeys(UPCOMING)]);
});

test('LCH-150 dev-stack 대기열 ③ 스냅샷을 막 부었으면 회차·사람·리더 키를 모두 지우고 cfg와 다른 키는 남긴다', () => {
  const stale = staleQueueKeys(ALL, { restored: true, notYetOpen: [UPCOMING] });
  assert.deepEqual(ALL.filter((k) => !stale.includes(k)), [
    `q:{event:${ON_SALE}}:cfg`, `q:{event:${UPCOMING}}:cfg`, `q:{event:${FROM_SNAPSHOT}}:cfg`, ...OTHER,
  ]);
});

test('LCH-150 dev-stack 대기열 ④ 시드 공연 가운데 지금 오픈 전인 회차만 고른다', () => {
  const now = new Date('2026-12-28T09:41:00Z');
  assert.deepEqual(notYetOpenEventIds(devContentPlan(now).productions, now), [
    'e0000001-0000-4000-8000-000000000001',
    'e0000005-0000-4000-8000-000000000005',
  ]);
});

test('LCH-150 dev-stack 대기열 ⑤ 시드의 매진 표시는 판매 상태가 이미 있으면 덮어쓰지 않는다(HSETNX)', () => {
  const key = `q:{event:${ON_SALE}}:notice`;
  assert.deepEqual(soldOutNoticeCommands(ON_SALE, 1798796479858), [
    ['HSETNX', key, 'saleState', 'SOLD_OUT'],
    ['HSETNX', key, 'soldOutTiers', '[]'],
    ['PEXPIREAT', key, '1798796479858'],
  ]);
});
