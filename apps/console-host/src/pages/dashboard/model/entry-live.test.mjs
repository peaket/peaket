// GAT-360 관제 입장 탭의 실제 값 해석 시험(F-05-8).
// ① readiness·alerts 계약 칸만 옮긴다(경보 목록 REST에 없는 detail은 읽지 않는다).
// ② 5xx·네트워크 오류를 까닭으로 남기고, 다시 읽으면 회복한다. 60초가 넘으면 오래된 값이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ENTRY_LIVE_STALE_MS,
  ageText,
  elapsedText,
  entryAlertsOf,
  entryLiveFailureText,
  entryLiveHasAny,
  entryScheduleOf,
  entryStageOf,
  isEntryLiveStale,
  loadEntryLive,
} from './entry-live.ts';

const NOW = Date.parse('2026-10-25T08:12:30Z');
const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const SCHEDULE = {
  opensAt: '2026-10-01T10:00:00Z',
  saleEndsAt: '2026-10-24T10:00:00Z',
  entryOpensAt: '2026-10-25T07:30:00Z',
  entryClosedAt: '2026-10-25T12:00:00Z',
};

test('GAT-360 ① readiness 일정과 경보 목록을 계약 칸만으로 옮긴다', async () => {
  const snapshot = await loadEntryLive(
    {
      readiness: async () => ({
        stage: 'entry',
        schedule: SCHEDULE,
        items: [],
        preview: { verdict: 'go', failedRequired: [], failedRecommended: [] },
      }),
      alerts: async () => ({
        seq: 9,
        items: [
          {
            alertId: 'a1',
            status: 'firing',
            startsAt: '2026-10-25T08:10:00Z',
            severity: 'SEV2',
            title: '스캐너가 2분 넘게 변경분을 받지 못했다',
            kind: 'hygiene',
            sourceKind: 'scanner-freshness:dev-1',
            // 경보 목록 REST는 detail을 싣지 않는다. 있어도 화면 값으로 옮기지 않는다.
            detail: { deviceName: '서문-02', gateZone: '서문', ageMs: 167_000, thresholdMs: 120_000 },
          },
          {
            alertId: 'a2',
            status: 'firing',
            startsAt: '2026-10-25T08:09:20Z',
            severity: 'SEV3',
            title: '중복 입장 이상 표시가 10분에 12건입니다',
            kind: 'hygiene',
            sourceKind: 'duplicate-surge:evt-1',
          },
          {
            alertId: 'a3',
            status: 'resolved',
            startsAt: '2026-10-25T08:00:00Z',
            severity: 'SEV3',
            title: '풀린 중복 입장 급증',
            kind: 'hygiene',
            sourceKind: 'duplicate-surge:evt-1',
          },
          { alertId: 'a4', status: 'firing', startsAt: '2026-10-25T08:11:00Z', severity: 'SEV2', title: '다른 경보', kind: 'slo', sourceKind: 'slo:hold' },
        ],
      }),
    },
    E,
    NOW,
  );

  assert.equal(snapshot.updatedAt, NOW);
  assert.equal(snapshot.scheduleError, null);
  assert.equal(snapshot.alertsError, null);
  assert.equal(snapshot.schedule.stage, 'entry');
  assert.equal(snapshot.schedule.entryOpensAt, SCHEDULE.entryOpensAt);
  assert.equal(snapshot.schedule.entryClosedAt, SCHEDULE.entryClosedAt);
  assert.deepEqual(snapshot.alerts.map((a) => a.kind), ['SCANNER_STALE', 'DUPLICATE_SURGE']);
  assert.deepEqual(snapshot.alerts[0], {
    kind: 'SCANNER_STALE',
    alertId: 'a1',
    severity: 'SEV2',
    title: '스캐너가 2분 넘게 변경분을 받지 못했다',
    startsAt: '2026-10-25T08:10:00Z',
    sourceKind: 'scanner-freshness:dev-1',
  });
  // detail 기반 칸(기기 이름·구역·경과·건수)은 계약에 없어 결과에 없다
  assert.equal('deviceName' in snapshot.alerts[0], false);
  assert.equal('gateZone' in snapshot.alerts[0], false);
  assert.equal('ageMs' in snapshot.alerts[0], false);
  assert.equal('count' in snapshot.alerts[1], false);
});

test('GAT-360 ① 입장 시작·마감이 없거나 단계 값이 계약 밖이면 세지 못함 까닭을 남긴다', () => {
  const ok = entryScheduleOf({ stage: 'entry', schedule: SCHEDULE });
  assert.equal(ok.stage, 'entry');
  assert.equal(ok.entryOpensAt, SCHEDULE.entryOpensAt);
  assert.equal(ok.entryClosedAt, SCHEDULE.entryClosedAt);
  assert.equal(ok.unavailable, undefined);

  const noEntry = entryScheduleOf({ stage: 'live', schedule: { opensAt: SCHEDULE.opensAt, saleEndsAt: SCHEDULE.saleEndsAt } });
  assert.equal(noEntry.entryOpensAt, null);
  assert.equal(noEntry.unavailable, '입장 시작 시각을 읽지 못했습니다');

  const noSchedule = entryScheduleOf({ stage: 'entry' });
  assert.equal(noSchedule.entryOpensAt, null);
  assert.equal(noSchedule.unavailable, '입장 일정을 읽지 못했습니다');

  const bad = entryScheduleOf({});
  assert.equal(bad.stage, null);
  assert.equal(bad.unavailable, '회차 단계를 읽지 못했습니다');

  const outsideContract = entryScheduleOf({ stage: 'rehearsal', schedule: SCHEDULE });
  assert.equal(outsideContract.stage, null);
  assert.equal(outsideContract.unavailable, '회차 단계 값이 계약에 없습니다');
});

test('GAT-360 ① 단계는 입장 시각과 지금으로 가르고, 시각이 없으면 서버 단계로 대신 가른다', () => {
  assert.equal(entryStageOf({ entryOpensAt: '2026-10-25T07:30:00Z', entryClosedAt: '2026-10-25T12:00:00Z', stage: 'entry' }, NOW), 'open');
  assert.equal(entryStageOf({ entryOpensAt: '2026-10-25T08:12:30Z', entryClosedAt: null, stage: 'entry' }, NOW), 'open');
  assert.equal(entryStageOf({ entryOpensAt: '2026-10-25T08:12:31Z', entryClosedAt: null, stage: 'entry' }, NOW), 'before');
  assert.equal(entryStageOf({ entryOpensAt: '2026-10-25T07:30:00Z', entryClosedAt: '2026-10-25T08:12:30Z', stage: 'none' }, NOW), 'closed');
  assert.equal(entryStageOf({ entryOpensAt: null, entryClosedAt: null, stage: null }, NOW), 'unknown');
  // 시각이 없어도 서버가 entry라고 하면 입장 중, 판매 단계면 입장 전이다
  assert.equal(entryStageOf({ entryOpensAt: null, entryClosedAt: null, stage: 'entry' }, NOW), 'open');
  assert.equal(entryStageOf({ entryOpensAt: null, entryClosedAt: null, stage: 'live' }, NOW), 'before');
  assert.equal(entryStageOf({ entryOpensAt: null, entryClosedAt: '2026-10-25T08:12:30Z', stage: 'none' }, NOW), 'closed');
});

test('GAT-360 ① 경보 목록 모양이 계약과 다르면 null, 걸린 두 종류가 아니면 뺀다', () => {
  assert.equal(entryAlertsOf(null), null);
  assert.equal(entryAlertsOf({ items: 'x' }), null);
  assert.deepEqual(entryAlertsOf({ items: [] }), []);
  const out = entryAlertsOf({
    items: [
      { alertId: 'a1', startsAt: '2026-10-25T08:10:00Z', severity: 'SEV2', title: '상태 없음', kind: 'hygiene', sourceKind: 'scanner-freshness:dev-1' },
      { alertId: 'a2', status: 'firing', startsAt: '2026-10-25T08:10:00Z', severity: 'SEV2', title: '종류 없음', kind: 'hygiene' },
      { alertId: 'a3', status: 'resolved', startsAt: '2026-10-25T08:10:00Z', severity: 'SEV2', title: '풀림', kind: 'hygiene', sourceKind: 'scanner-freshness:dev-2' },
    ],
  });
  assert.deepEqual(out, []);
});

test('GAT-360 ② 5xx·네트워크 오류를 까닭으로 남기고, 다시 읽으면 회복한다', async () => {
  const failed = await loadEntryLive(
    {
      readiness: async () => {
        throw { status: 503, data: { type: 'https://peaket.example/problems/readiness-source-unavailable' } };
      },
      alerts: async () => {
        throw new Error('offline');
      },
    },
    E,
    NOW,
  );
  assert.equal(failed.schedule, null);
  assert.equal(failed.alerts, null);
  assert.match(failed.scheduleError, /core-svc 판매 설정/);
  assert.match(failed.alertsError, /네트워크 오류/);
  assert.equal(entryLiveHasAny(failed), false);
  assert.match(entryLiveFailureText(failed), /회차 단계/);
  assert.match(entryLiveFailureText(failed), /입장 경보/);

  const retried = await loadEntryLive(
    {
      readiness: async () => ({ stage: 'entry', schedule: SCHEDULE }),
      alerts: async () => ({ seq: 1, items: [] }),
    },
    E,
    NOW + 30_000,
  );
  assert.equal(entryLiveHasAny(retried), true);
  assert.equal(retried.updatedAt, NOW + 30_000);
  assert.equal(retried.scheduleError, null);
  assert.equal(retried.alertsError, null);
  assert.deepEqual(retried.alerts, []);
});

test('GAT-360 ② 한쪽 원천만 실패하면 다른 쪽 값은 살리고 까닭을 남긴다', async () => {
  const partial = await loadEntryLive(
    {
      readiness: async () => {
        throw { status: 500 };
      },
      alerts: async () => ({
        seq: 1,
        items: [
          {
            alertId: 'a1',
            status: 'firing',
            startsAt: '2026-10-25T08:10:00Z',
            severity: 'SEV2',
            title: '스캐너가 2분 넘게 변경분을 받지 못했다',
            kind: 'hygiene',
            sourceKind: 'scanner-freshness:dev-1',
          },
        ],
      }),
    },
    E,
    NOW,
  );
  assert.equal(partial.schedule, null);
  assert.match(partial.scheduleError, /HTTP 500/);
  assert.equal(partial.alerts.length, 1);
  assert.equal(entryLiveHasAny(partial), true);
});

test('GAT-360 ② 갱신 시각이 60초를 넘으면 오래된 값이고, 지난 시간 글은 값이 없으면 세지 못함이다', () => {
  assert.equal(isEntryLiveStale(NOW, NOW + ENTRY_LIVE_STALE_MS), false);
  assert.equal(isEntryLiveStale(NOW, NOW + ENTRY_LIVE_STALE_MS + 1), true);
  assert.equal(ageText(0), '방금');
  assert.equal(ageText(999), '방금');
  assert.equal(ageText(63_000), '1분 3초 전');
  assert.equal(ageText(-1), '세지 못함');
  assert.equal(elapsedText('2026-10-25T08:10:00Z', NOW), '2분 30초 전');
  assert.equal(elapsedText(null, NOW), '시각을 읽지 못함');
});
