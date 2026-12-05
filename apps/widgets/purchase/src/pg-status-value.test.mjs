// 구매 콘솔 '결제사' 위젯 글자(OPS-140-W2, docs/features/control-tower.md §2, docs/observability.md:157·:260·:476).
// 승인 호출 p99는 callP99Seconds, 결제 확정 소요 p99는 direct 경로(confirmP99DirectSeconds)를 큰 숫자로,
// 전체(direct+retry_queue) p99는 '전체(재시도 포함) p99 …' 작은 줄로 그린다. 값이 없는 칸은 0이 아니라 '—'다.
// 순수 모듈이라 Node 내장 시험 실행기로 그대로 읽는다(구현이 package.json test 스크립트를 더한다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pgStatusTextOf } from './pg-status-value.ts';

const AT = '2026-12-05T01:00:00.000Z';
const DASH = '—';

const row = (o = {}) => ({ pg: 'toss', limitRatio: 42, circuitOpen: false, inflight: 3, saturatedPerMin: 0, ...o });
const valueOf = (pgs) => ({ widgetKey: 'purchase-pg-status.summary', source: 'prometheus', at: AT, eventId: null, pgs });

/** 반환한 글자 객체의 문자열을 모두 모은다(칸 이름에 매이지 않고 화면 글자를 본다) */
function stringsOf(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsOf(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) stringsOf(x, out);
  return out;
}

test('OPS-140-W2-1 승인 호출 p99 1.2초·direct 확정 p99 2.3초·전체 p99 7.2초를 글자로 그린다', () => {
  const text = pgStatusTextOf(valueOf([row({ callP99Seconds: 1.2, confirmP99DirectSeconds: 2.3, confirmP99AllSeconds: 7.2 })]));
  assert.equal(text.primary.callP99, '1.2초');
  assert.equal(text.primary.confirmP99, '2.3초');
  const strings = stringsOf(text);
  const full = strings.find((s) => s.includes('전체(재시도 포함)'));
  assert.ok(full, `전체(재시도 포함) p99 줄이 없다: ${JSON.stringify(text)}`);
  assert.match(full, /전체\(재시도 포함\) p99 7\.2초/);
  assert.deepEqual(
    strings.filter((s) => /NaN|undefined|null/.test(s)),
    [],
    `값이 아닌 글자가 있다: ${JSON.stringify(strings)}`,
  );
});

test('OPS-140-W2-2 세 p99 칸이 null이면 0이 아니라 —이고 NaN·undefined가 없다', () => {
  const text = pgStatusTextOf(valueOf([row({ callP99Seconds: null, confirmP99DirectSeconds: null, confirmP99AllSeconds: null })]));
  assert.equal(text.primary.callP99, DASH);
  assert.equal(text.primary.confirmP99, DASH);
  const strings = stringsOf(text);
  assert.deepEqual(
    strings.filter((s) => /NaN|undefined|null/.test(s)),
    [],
    `값이 아닌 글자가 있다: ${JSON.stringify(strings)}`,
  );
  assert.deepEqual(
    strings.filter((s) => /p99\s+[\d.]+초/.test(s)),
    [],
    `값이 없는데 p99 초 단위 숫자가 있다: ${JSON.stringify(strings)}`,
  );
  const full = strings.find((s) => s.includes('전체(재시도 포함)'));
  assert.ok(full, `전체(재시도 포함) p99 줄이 없다: ${JSON.stringify(text)}`);
  assert.ok(full.includes(DASH), `null인 전체 p99가 —가 아니다: ${full}`);
  assert.ok(strings.filter((s) => s === DASH).length >= 3, `—가 세 칸에 모자란다: ${JSON.stringify(strings)}`);
});

test('OPS-140-W2-3 값이 없거나 source-unavailable이면 기존 결제사 지표 없음·지표 없음 문구 그대로다', () => {
  const cases = [
    ['pgs 없음', valueOf([])],
    ['source-unavailable', { widgetKey: 'purchase-pg-status.summary', source: 'prometheus', at: AT, eventId: null, error: 'source-unavailable' }],
  ];
  for (const [name, value] of cases) {
    const text = pgStatusTextOf(value);
    assert.equal(text.primary.name, '결제사 지표 없음', name);
    assert.equal(text.primary.approval, DASH, name);
    assert.equal(text.primary.callP99, DASH, name);
    assert.equal(text.primary.confirmP99, DASH, name);
    assert.equal(text.fallback.name, '대체 결제사', name);
    assert.equal(text.fallback.status, '지표 없음', name);
  }
});
