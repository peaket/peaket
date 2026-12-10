// R-T53 ⑬ SCR-047 온세일 미룸 모델(F-07-15-defer, 계획 docs/review/plans/F-07-15-defer.md §3.3 C1~C3).
// 정본: docs/design/d5-screen-blueprint.md §7.8 상태 표 '온세일 미룸' 행·진행률 문단, docs/features/transfer-refund.md §5 '관제 진행률에 싣기'·§11 R-T53 ⑬.
// 구현이 맞출 이름: live.ts의 onsaleDeferralOf(raw)·onsaleDeferralBanner(view)·progressOf(raw).onsaleDeferral(열거하지 않는 속성).
// 이름공간 가져오기로 부른다: 기준 트리에 없는 이름을 직접 가져오면 모듈 연결 단계에서 파일째 실패한다(RV0715-06 교훈).
// 그래서 기준 트리에서 C1·C2는 시험별 TypeError(함수 없음), C3은 칸 없음 단언으로 실패한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as live from './live.ts';

// d5 §7.8 '온세일 미룸' 배너 첫 문장(정본 글자 그대로). 아래 시험이 정본 행에 이 글이 있는지도 본다
const TITLE = '대형·중형 공연의 온세일 윈도우라 새 환불 묶음을 미뤘습니다. 이미 시작한 묶음은 끝냅니다';
const d5 = readFileSync(new URL('../../../../../../docs/design/d5-screen-blueprint.md', import.meta.url), 'utf8');

const SINCE = '2026-12-08T04:15:00.000Z';
const UNTIL = '2026-12-08T05:20:00.000Z';

test('R-T53 ⑬ onsaleDeferralOf는 시각 둘을 읽고 모양이 틀리면 null이다', () => {
  assert.deepEqual(live.onsaleDeferralOf({ since: SINCE, until: UNTIL }), { since: SINCE, until: UNTIL });
  // 모르는 키는 버린다
  const parsed = live.onsaleDeferralOf({ since: SINCE, until: UNTIL, secret: '내부', reason: 'x' });
  assert.deepEqual(parsed, { since: SINCE, until: UNTIL });
  assert.deepEqual(Object.keys(parsed).sort(), ['since', 'until']);

  const broken = [
    undefined,
    null,
    'x',
    [SINCE, UNTIL],
    { since: Date.parse(SINCE), until: Date.parse(UNTIL) },
    { since: '', until: UNTIL },
    { since: SINCE, until: '' },
    { since: 'not-a-time', until: UNTIL },
    { since: SINCE, until: 'later' },
    { since: SINCE },
    { until: UNTIL },
    { since: UNTIL, until: UNTIL },
    { since: UNTIL, until: SINCE },
  ];
  for (const raw of broken) assert.equal(live.onsaleDeferralOf(raw), null, JSON.stringify(raw) ?? String(raw));
});

test('R-T53 ⑬ onsaleDeferralBanner는 d5 §7.8 문구와 다시 볼 시각을 KST로 만든다', () => {
  // 시험의 문구가 정본 행과 같은지 먼저 본다(정본이 바뀌면 이 시험이 먼저 깨진다)
  const row = d5.split('\n').find((l) => l.startsWith('| 온세일 미룸 |'));
  assert.ok(row, 'd5 §7.8 상태 표에 온세일 미룸 행이 없다');
  assert.ok(row.includes(`"${TITLE}"`), 'd5 §7.8 온세일 미룸 행의 배너 문구가 시험과 다르다');
  assert.ok(row.includes('"{다시 볼 시각}에 다시 확인합니다"'));
  assert.ok(row.includes('`12/8(화) 14:20 KST`'));

  // 시스템 시간대가 KST가 아니어도 같은 글이어야 한다(Intl·지역 시각에 기대지 않는다)
  // RV-02: Node 24는 `delete process.env.TZ`로 시간대를 다시 읽지 않는다. 처음 시간대를 적어 두고 되돌릴 때 대입한다
  const savedTz = process.env.TZ;
  const originalZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, 'America/Los_Angeles', '시간대 바꾸기가 먹지 않았다');
    assert.deepEqual(live.onsaleDeferralBanner({ since: SINCE, until: UNTIL }), { title: TITLE, detail: '12/8(화) 14:20 KST에 다시 확인합니다' });
    // UTC 15:00은 KST 다음 날 00:00이다(날짜·요일이 바뀌는 경계)
    assert.equal(live.onsaleDeferralBanner({ since: SINCE, until: '2026-12-08T15:00:00.000Z' }).detail, '12/9(수) 00:00 KST에 다시 확인합니다');
    // 월·일은 0을 채우지 않고 시·분은 두 자리다
    assert.equal(live.onsaleDeferralBanner({ since: '2027-01-04T22:00:00.000Z', until: '2027-01-04T23:05:00.000Z' }).detail, '1/5(화) 08:05 KST에 다시 확인합니다');
  } finally {
    process.env.TZ = savedTz ?? originalZone;
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, originalZone, '시간대가 처음 값으로 돌아오지 않았다');
  }
});

test('R-T53 ⑬ progressOf는 onsaleDeferral을 열거하지 않는 속성으로 붙이고 기존 키 목록은 그대로다', () => {
  const raw = {
    total: 30,
    done: 8,
    failed: 5,
    accountPending: 2,
    perPg: [{ pg: 'TOSS', state: 'RUNNING', done: 8, failed: 5, unknown: 0 }],
    onsaleDeferral: { since: SINCE, until: UNTIL, secret: '내부' },
  };
  const p = live.progressOf(raw);
  assert.deepEqual(p.onsaleDeferral, { since: SINCE, until: UNTIL });
  assert.deepEqual(Object.keys(p).sort(), ['accountPending', 'done', 'failed', 'perPg', 'total']);
  // 진행률 값은 그대로다
  assert.deepEqual({ total: p.total, done: p.done, failed: p.failed, accountPending: p.accountPending }, { total: 30, done: 8, failed: 5, accountPending: 2 });
  // 상세 해석(detailView)도 같은 칸을 지난다
  assert.deepEqual(live.detailView({ requestId: 'req-1', status: 'RUNNING', progress: raw }).progress.onsaleDeferral, { since: SINCE, until: UNTIL });

  // 없거나 모양이 틀리면 null이고(배너 없음), 진행률은 그대로 그린다
  const { onsaleDeferral: _drop, ...without } = raw;
  const none = live.progressOf(without);
  assert.equal(none.onsaleDeferral, null);
  assert.equal(none.total, 30);
  const wrong = live.progressOf({ ...raw, onsaleDeferral: { since: UNTIL, until: SINCE } });
  assert.equal(wrong.onsaleDeferral, null);
  assert.equal(wrong.done, 8);
  assert.equal(live.progressOf({ ...raw, onsaleDeferral: 'x' }).onsaleDeferral, null);
  assert.deepEqual(Object.keys(none).sort(), ['accountPending', 'done', 'failed', 'perPg', 'total']);
});
