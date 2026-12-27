// SCR-037 현장 운영 실제 값·미리보기 해석 시험(시험 이름에 요구사항·시험 ID를 단다).
// 계약(docs/api/openapi.yaml GateStatus·GateFlagPage)의 칸만 읽고, 응답에 없는 값은 '원천 없음'인지 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { PARTNER_API_SOURCE } from '../../../shared/lib/test-partner-api-source.mjs';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const load = async () => ({ ...(await import('./gate-view.ts')), ...(await import('./ops-flags.ts')), ...(await import('./ops-rounds.ts')) });

/** 2026-10-25 17:12:10 KST */
const NOW = Date.parse('2026-10-25T08:12:10Z');
const ROUND = {
  eventId: '0199b7d2-1111-7a2b-8c3d-000000000001',
  startsAt: '2026-10-25T09:00:00Z',
  startsAtText: '10/25(일) 18:00 KST',
  entryOpensAt: '2026-10-25T07:30:00Z',
  entryOpensText: '16:30 KST',
  entryClosedAt: null,
  reentryAllowed: false,
};

const RAW = {
  devices: [
    { deviceId: 'd1', name: '동문-01', placement: { gateZone: '동문', mode: 'IN', version: 2 }, ready: true, packageSeq: 48291, lastSyncAt: '2026-10-25T08:11:52Z', pendingUploads: 0 },
    { deviceId: 'd2', name: '동문-03', placement: { gateZone: '동문', mode: 'IN', version: 2 }, ready: true, packageSeq: 48262, lastSyncAt: '2026-10-25T08:08:40Z', pendingUploads: 12 },
    { deviceId: 'd3', name: '서문-03', placement: { gateZone: '서문', mode: 'IN', version: 1 }, ready: false, pendingUploads: 0 },
  ],
  entriesByZone: { 서문: 580, 동문: 624 },
  rejectsByReason: { QR_EXPIRED: 5, WRONG_ZONE: 4, ALREADY_IN: 3 },
  openFlags: 1,
  boothCount: 2,
  overrideCount: 3,
};

test('SCR-037 ① gate-status를 기기·구역·거부·이상 표시·부스/예외 통과·마감 값으로 옮긴다', async () => {
  const { gateViewOf } = await load();
  const v = gateViewOf(RAW, ROUND, NOW);

  assert.deepEqual(v.time, { entryOpens: '16:30 KST', now: '17:12 KST', startsAt: '18:00 KST', entryCloses: null, closed: false });
  assert.deepEqual(
    v.tiles.map((t) => [t.label, t.value]),
    [
      ['기기 준비', '2/3대'],
      ['입장', '1,204명'],
      ['거부', '12건'],
      ['이상 표시', '1건'],
    ],
  );
  assert.match(v.tiles[0].meta, /1대 미보고/);
  assert.match(v.tiles[1].meta, /전체 티켓 수 원천 없음/);
  assert.match(v.tiles[2].meta, /확인 필요 건수 원천 없음/);
  assert.match(v.tiles[3].meta, /미처리\(OPEN\) 1건/);

  // 기기: 응답에 없는 로그인은 원천 없음, 2분 넘은 동기화는 경보, 미보고는 미보고
  assert.equal(v.devices.length, 3);
  assert.deepEqual(
    v.devices.map((d) => [d.device, d.zone, d.mode, d.ready, d.login, d.serial, d.lastSync, d.syncAge, d.label]),
    [
      ['동문-01', '동문', '입장', true, '원천 없음', '#48291', '17:11:52 KST', '18초 전', '준비'],
      ['동문-03', '동문', '입장', true, '원천 없음', '#48262', '17:08:40 KST', '3분 전', '동기화 지연'],
      ['서문-03', '서문', '입장', false, '원천 없음', '원천 없음', '원천 없음', null, '미보고'],
    ],
  );
  assert.equal(v.devices[1].pendingUploads, '12건');
  assert.equal(v.devices[1].pendingBold, true);
  assert.equal(v.devices[2].badge, 'badge');

  // 구역: 서버가 준 이름·건수만. 티켓 수·비율은 없으므로 막대를 그리지 않는다
  assert.deepEqual(
    v.zones.map((z) => [z.zone, z.count, z.bar]),
    [
      ['동문', '624명', null],
      ['서문', '580명', null],
    ],
  );
  assert.match(v.zones[0].meta, /원천 없음/);
  assert.match(v.zones[0].text, /티켓 수와 비율은 응답에 없음/);

  // 사유: d5의 다섯 줄을 먼저 두고, 응답에만 있는 코드는 덧붙인다
  assert.deepEqual(
    v.rejects.map((r) => [r.reason, r.verdict, r.count]),
    [
      ['유효시간이 지난 QR', '거부', '5건'],
      ['다른 게이트 구역', '거부', '4건'],
      ['키 미반영', '거부', '원천 없음'],
      ['퇴장 기록 없음', '확인 필요', '원천 없음'],
      ['입장 기록 없음', '확인 필요', '원천 없음'],
      ['이미 입장함(ALREADY_IN)', '거부', '3건'],
    ],
  );

  assert.deepEqual(v.close, { openFlags: '1건', overrides: '3건', booths: '2건', unreported: '1대' });
  assert.deepEqual(v.placements.map((p) => [p.device, p.zone, p.mode]), [
    ['동문-01', '동문', '입장'],
    ['동문-03', '동문', '입장'],
    ['서문-03', '서문', '입장'],
  ]);
  assert.equal(v.readiness.readyCount, 2);
  assert.equal(v.readiness.deviceCount, 3);
  assert.equal(v.readiness.interactive, false);
  assert.equal(v.readiness.spareNote, '원천 없음');
  assert.equal(v.reentryAllowed, false);
  assert.equal(v.editPlacements, true);
  // 옛 서버는 구역별 티켓 수를 주지 않는다. 지금 기기를 둔 구역만 고를 수 있다
  assert.equal(v.zoneSummary, null);
  assert.deepEqual(v.gateZones, ['동문', '서문']);
  assert.equal(v.syncAlerts.length, 1);
  assert.match(v.syncAlerts[0], /동문-03 동기화 3분 넘음/);
  assert.match(v.syncAlerts[0], /업로드 대기 12건/);
  assert.match(v.sourceNotes.devices, /로그인 상태는 gate-status 응답에 없습니다/);
});

test('SCR-037 ⑥ 배치하지 않은 기기는 배치 표에만 나오고 준비·미보고 수에는 세지 않는다. 구역은 티켓이 있거나 기기를 둔 곳이다', async () => {
  const { gateViewOf } = await load();
  const v = gateViewOf({ ...RAW, devices: [...RAW.devices, { deviceId: 'd4', name: '예비-01', ready: false, pendingUploads: 0 }], ticketsByZone: { 북문: 30, 동문: 1200 } }, ROUND, NOW);
  assert.deepEqual(v.placements.map((p) => [p.key, p.zone, p.version]), [['d1', '동문', 2], ['d2', '동문', 2], ['d3', '서문', 1], ['d4', null, 0]]);
  assert.equal(v.readiness.deviceCount, 3);
  assert.equal(v.close.unreported, '1대');
  assert.deepEqual(v.gateZones, ['동문', '북문', '서문']);
  assert.deepEqual(v.zoneSummary, [{ zone: '동문', tickets: '티켓 1,200장', placed: '배치 2대' }, { zone: '북문', tickets: '티켓 30장', placed: '배치 0대' }]);
});

test('SCR-037 ① 응답에 없는 값은 0으로 만들지 않고 원천 없음으로 둔다', async () => {
  const { gateViewOf } = await load();
  const v = gateViewOf({}, null, NOW);

  assert.deepEqual(
    v.tiles.map((t) => t.value),
    ['원천 없음', '원천 없음', '원천 없음', '원천 없음'],
  );
  assert.deepEqual(v.time, { entryOpens: null, now: '17:12 KST', startsAt: null, entryCloses: null, closed: false });
  assert.deepEqual(v.devices, []);
  assert.deepEqual(v.zones, []);
  assert.equal(v.rejects.length, 5);
  assert.ok(v.rejects.every((r) => r.count === '원천 없음'));
  assert.deepEqual(v.close, { openFlags: '원천 없음', overrides: '원천 없음', booths: '원천 없음', unreported: '원천 없음' });
  assert.equal(v.readiness.readyCount, null);
  assert.equal(v.readiness.deviceCount, null);
  assert.equal(v.readiness.spareNote, '원천 없음');
  assert.match(v.sourceNotes.zones, /원천|없습니다/);
  assert.match(v.sourceNotes.rejects, /원천 없음/);
});

test('SCR-037 ① 배치된 구역에 입장 기록이 없으면 0으로 지어내지 않고 원천 없음으로 남긴다', async () => {
  const { gateViewOf } = await load();
  const v = gateViewOf(
    {
      devices: [{ deviceId: 'd9', name: '서문-01', placement: { gateZone: '서문', mode: 'IN' }, ready: true, lastSyncAt: '2026-10-25T08:12:00Z', pendingUploads: 0 }],
      entriesByZone: { 동문: 10 },
    },
    null,
    NOW,
  );
  assert.deepEqual(v.zones.map((z) => [z.zone, z.count]), [
    ['동문', '10명'],
    ['서문', '원천 없음'],
  ]);
  assert.match(v.zones[1].meta, /응답에 없음/);
});

test('SCR-037 ① entryClosedAt이 지난 뒤에만 마감으로 그리고 지금·마감 예정을 감춘다', async () => {
  const { gateViewOf } = await load();
  const future = gateViewOf({ ...RAW, entryClosedAt: '2026-10-25T14:12:00Z' }, ROUND, NOW);
  assert.equal(future.mode, 'live');
  assert.equal(future.time.closed, false);
  assert.equal(future.time.entryCloses, '23:12 KST', '마감 예정 시각은 그대로 보인다');

  const v = gateViewOf({ ...RAW, entryClosedAt: '2026-10-25T14:12:00Z' }, ROUND, Date.parse('2026-10-25T14:20:00Z'));
  assert.equal(v.mode, 'closed');
  assert.equal(v.time.closed, true);
  assert.equal(v.time.now, null);
  assert.equal(v.time.entryCloses, '23:12 KST');
});

test('SCR-037 ② flags를 종류·시각·처리 결과로 옮기고 커서를 그대로 돌려준다', async () => {
  const { flagPageOf } = await load();
  const page = flagPageOf({
    items: [
      { flagId: 'f1', seatLabel: 'S2구역 3열 14번', kind: 'DUPLICATE', awareness: 'KNOWN', status: 'OPEN', createdAt: '2026-10-25T08:00:44Z' },
      { flagId: 'f2', seatLabel: 'R1구역 12열 7번', kind: 'NO_EXIT', awareness: 'CONCURRENT', status: 'OK', createdAt: '2026-10-25T07:51:08Z' },
      { flagId: 'f3', kind: 'DUPLICATE', awareness: 'CONCURRENT', status: 'SUSPECT', createdAt: '2026-10-25T07:42:30Z' },
      { flagId: 'f4', seatLabel: 'S1구역 7열 20번', kind: 'AFTER_CLOSE', status: 'UNDETERMINED', createdAt: '2026-10-25T14:31:05Z' },
      { flagId: 'f5', seatLabel: 'A1구역 1열 1번', kind: 'OVERRIDE_REVIEW', status: 'OPEN', createdAt: '2026-10-25T07:30:00Z' },
    ],
    nextCursor: 'cursor-2',
  });
  assert.equal(page.nextCursor, 'cursor-2');
  assert.deepEqual(
    page.rows.map((r) => [r.key, r.seat, r.kind, r.at, r.result, r.badge]),
    [
      ['f1', 'S2구역 3열 14번', '중복 입장(알고도 통과)', '17:00:44 KST', '미처리', 'badge badge-warning'],
      ['f2', 'R1구역 12열 7번', '퇴장 기록 없음', '16:51:08 KST', '정상 확인', 'badge badge-success'],
      ['f3', '좌석 표시 없음', '중복 입장(동시)', '16:42:30 KST', '부정 의심', 'badge badge-danger'],
      ['f4', 'S1구역 7열 20번', '마감 뒤 도착', '23:31:05 KST', '판단 불가', 'badge'],
      ['f5', 'A1구역 1열 1번', '예외 통과 사후 검토', '16:30:00 KST', '미처리', 'badge badge-warning'],
    ],
  );

  assert.equal(flagPageOf({ items: 'nope' }), null);
  assert.equal(flagPageOf({}), null);
  assert.equal(flagPageOf({ items: [{ seatLabel: 'A' }] }), null, 'flagId·시각이 빠진 줄은 빈 목록으로 속이지 않는다');
});

test('SCR-037 ② 커서 더 보기는 같은 flagId를 두 번 그리지 않는다', async () => {
  const { flagPageOf, mergeFlagRows } = await load();
  const first = flagPageOf({ items: [{ flagId: 'f1', seatLabel: 'A', kind: 'NO_EXIT', status: 'OPEN', createdAt: '2026-10-25T08:00:00Z' }], nextCursor: 'c2' });
  const second = flagPageOf({
    items: [
      { flagId: 'f1', seatLabel: 'A', kind: 'NO_EXIT', status: 'OPEN', createdAt: '2026-10-25T08:00:00Z' },
      { flagId: 'f2', seatLabel: 'B', kind: 'NO_EXIT', status: 'OK', createdAt: '2026-10-25T07:00:00Z' },
    ],
    nextCursor: null,
  });
  const merged = mergeFlagRows(first.rows, second.rows);
  assert.deepEqual(merged.map((r) => r.key), ['f1', 'f2']);
});

test('SCR-037 ① 회차는 실제 eventId로 만들고 startsAt을 KST 날짜+시각으로 보인다', async () => {
  const { opsRoundsOf } = await load();
  const rounds = opsRoundsOf({
    events: [
      { eventId: '0199b7d2-2222-7a2b-8c3d-000000000002', startsAt: '2026-10-26T08:00:00Z', entryOpensAt: '2026-10-26T06:30:00Z', entryClosedAt: null, reentryAllowed: true },
      { eventId: '0199b7d2-1111-7a2b-8c3d-000000000001', startsAt: '2026-10-25T09:00:00Z', entryOpensAt: '2026-10-25T07:30:00Z', entryClosedAt: null, reentryAllowed: false },
      { eventId: '', startsAt: '2026-10-27T09:00:00Z' },
    ],
  });
  assert.deepEqual(rounds.map((r) => r.eventId), [
    '0199b7d2-1111-7a2b-8c3d-000000000001',
    '0199b7d2-2222-7a2b-8c3d-000000000002',
  ]);
  assert.equal(rounds[0].startsAtText, '10/25(일) 18:00 KST');
  assert.equal(rounds[0].entryOpensText, '16:30 KST');
  assert.equal(rounds[0].reentryAllowed, false);
  assert.equal(rounds[1].reentryAllowed, true);
});

test('SCR-037 ① 처음 열 회차는 지금 입장 창 안 → 다음 → 마지막 순서로 고른다', async () => {
  const { defaultOpsRoundOf } = await load();
  const rounds = [
    { eventId: 'r1', startsAt: '2026-10-24T09:00:00Z', entryOpensAt: '2026-10-24T07:30:00Z', entryClosedAt: '2026-10-24T14:00:00Z' },
    { eventId: 'r2', startsAt: '2026-10-25T09:00:00Z', entryOpensAt: '2026-10-25T07:30:00Z', entryClosedAt: null },
    { eventId: 'r3', startsAt: '2026-10-26T09:00:00Z', entryOpensAt: '2026-10-26T07:30:00Z', entryClosedAt: null },
  ];
  assert.equal(defaultOpsRoundOf(rounds, Date.parse('2026-10-25T08:00:00Z'))?.eventId, 'r2');
  assert.equal(defaultOpsRoundOf(rounds, Date.parse('2026-10-27T08:00:00Z'))?.eventId, 'r3');
  assert.equal(defaultOpsRoundOf([], Date.parse('2026-10-25T08:00:00Z')), null);
});

test('SCR-037 ④ ?state= 미리보기 보드는 목업 값과 이상 표시 갱신 문구를 그대로 유지한다', async () => {
  const { previewOpsViewOf } = await import('./ops-preview.ts');
  const live = previewOpsViewOf('live', false);
  assert.equal(live.mode, 'live');
  assert.equal(live.tiles[1].value, '1,204');
  assert.equal(live.zones[0].bar, 52);
  assert.equal(live.flags.length, 3);
  assert.equal(live.flagsSub, '10초 [가정]마다 갱신 · 17:12:10 KST');
  assert.equal(live.editPlacements, true);
  assert.equal(live.time.now, '17:12 KST');
  assert.equal(live.time.closed, false);
  assert.equal(live.syncAlerts.length, 1);

  const noFlag = previewOpsViewOf('live', true);
  assert.equal(noFlag.flags.length, 0);

  const closed = previewOpsViewOf('closed', false);
  assert.equal(closed.time.closed, true);
  assert.equal(closed.time.entryCloses, '23:12 KST');
  assert.equal(closed.flags.length, 4);

  const pre = previewOpsViewOf('pre', false);
  assert.equal(pre.readiness.pre, true);
  assert.equal(pre.time.now, '16:00 KST');
  assert.equal(pre.tiles[1].value, '입장 전');
});

test('SCR-037 실제 경로 선택은 소문자 UUID+?state= 없음일 때만이고 목업 회차는 미리보기다', async () => {
  const { fieldStaffModeOf } = await import('./live.ts');
  assert.equal(fieldStaffModeOf('0199b7d2-1111-7a2b-8c3d-000000000001', undefined), 'live');
  assert.equal(fieldStaffModeOf('0199b7d2-1111-7a2b-8c3d-000000000001', { state: '현장 운영' }), 'preview');
  assert.equal(fieldStaffModeOf('evt-lumen-2026', undefined), 'preview');
  assert.equal(fieldStaffModeOf('perf-lumen-1025', undefined), 'preview');
});

test('SCR-037 실제 경로는 계약 operationId와 eventId·cursor를 그대로 넘긴다', () => {
  const src = PARTNER_API_SOURCE;
  assert.match(src, /export async function getPartnerEventGateStatus\(eventId: string, signal\?: AbortSignal\)/);
  assert.match(src, /OPERATIONS\.getPartnerEventGateStatus[\s\S]{0,120}params: \{ eventId \}[\s\S]{0,40}signal/);
  assert.match(src, /export async function listPartnerEventFlags\(/);
  assert.match(src, /OPERATIONS\.listPartnerEventFlags[\s\S]{0,120}\{ params: \{ eventId \}, query, signal \}/);
  assert.doesNotMatch(src, /\/v1\/partner\/events\/\$\{eventId\}\/gate-status/);
});
