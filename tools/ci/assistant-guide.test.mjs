// A-T33 ⑧ 분석 도우미가 AI에 주는 설명의 생성기(tools/ci/assistant-guide.mjs, docs/features/analytics.md §8.6.6)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { guideFrom, SOURCES } from './assistant-guide.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const texts = () => Object.fromEntries(Object.entries(SOURCES).map(([key, path]) => [key, readFileSync(`${ROOT}${path}`, 'utf8').replaceAll('\r\n', '\n')]));
const badOf = (change) => guideFrom({ ...texts(), ...change(texts()) }).bad;

test('A-T33 ⑧ 지금 원본은 통과하고 만든 파일이 원본과 같다', () => {
  assert.deepEqual(guideFrom(texts()).bad, []);
  execFileSync(process.execPath, [fileURLToPath(new URL('./assistant-guide.mjs', import.meta.url))], { stdio: 'pipe' });
});

test('A-T33 ⑧ 지표 마흔둘과 뷰 열하나, 예시 스무 개를 싣고 회차를 거르는 칸은 싣지 않는다', () => {
  const { guide } = guideFrom(texts());
  assert.equal(guide.metrics.length, 42);
  assert.equal(guide.views.length, 11);
  assert.equal(guide.choiceExamples.length + guide.sqlExamples.length, 20);
  assert.ok(guide.views.every((v) => v.columns.every((c) => c.name !== 'event_id')));
});

test('A-T33 ⑧ 부르는 말이 두 지표에 겹치면 막는다', () => {
  const bad = badOf((t) => ({ metrics: t.metrics.replace('aliases: ["매출", ', 'aliases: ["매출", "몇 석 팔렸나", ') }));
  assert.equal(bad.length, 1);
  assert.match(bad[0], /'몇 석 팔렸나'이\(가\) 지표 sales_amount와 sold_seats에 함께 있다/);
});

test('A-T33 ⑧ 기간이 빠진 지표를 막는다', () => {
  const bad = badOf((t) => ({ metrics: t.metrics.replace('unit: SEAT, period: 판매 시작부터 기준 시각까지, ', 'unit: SEAT, ') }));
  assert.deepEqual(bad, ['지표 sold_seats: period이(가) 없다']);
});

test('A-T33 ⑧ 정답 질문과 같은 예시를 막는다', () => {
  const bad = badOf((t) => ({ examples: t.examples.replace('이번에 표를 얼마어치 팔았어?', '이번 회차 매출이 얼마야') }));
  assert.deepEqual(bad, ['정답 질문 M01이(가) 예시와 같은 질문이다']);
});
