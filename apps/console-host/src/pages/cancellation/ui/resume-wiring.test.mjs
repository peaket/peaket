// SCR-047 재개 화면 배선(F-07-15 I-06). 일시정지·재개 호출, 사유 필수, commander만, 재개 조건 표시를 본다.
// 기준 트리에는 새 호출·버튼·배지가 없어 실패한다.
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = pageSource(new URL('../', import.meta.url));
const model = read('../model/live.ts');

test('SCR047_일시정지와_재개를_생성_호출로_부른다', () => {
  assert.match(page, /createOpsEventCancellationPause/);
  assert.match(page, /createOpsEventCancellationResumption/);
  assert.match(page, /reason: .*trim\(\)/);
  // '전체'는 pg를 싣지 않는다(d5 §7.8 '비우면 전체')
  assert.match(page, /actionPg === ALL \? \{\} : \{ pg: actionPg \}/);
});

test('SCR047_commander만_일시정지_재개를_누를_수_있다', () => {
  // 다른 역할에게는 단추 대신 까닭을 보인다. 눌러 보는 시험은 cancellation-writes.test.mjs의 F-07-15다
  assert.match(page, /if \(role !== 'commander'\) return <p className="hint">일시정지와 재개는 commander만 합니다/);
});

test('SCR047_재개_조건_배지를_결제사_몫마다_보인다', () => {
  assert.match(page, /resumeBadgeOf\(/);
  assert.match(page, /재개 조건/);
  assert.match(model, /resumeConditionOf/);
  assert.match(model, /ELIGIBLE/);
  assert.match(model, /NO_SAMPLE/);
  assert.match(model, /CIRCUIT_UNAVAILABLE/);
});

test('SCR047_조건이_나빠도_재개를_막지_않고_경고만_보인다', () => {
  assert.doesNotMatch(page, /disabled=\{.*state !== 'ELIGIBLE'/);
  assert.match(page, /\{ warn: 'badge-warning', muted: 'badge', ok: 'badge-success' \}/);
  assert.match(page, /RESUME_BADGE_CLASS\[badge\.tone\]/);
});

test('SCR047_사유가_비면_보내지_않고_오류를_보인다', () => {
  assert.match(page, /사유를 적어 주세요/);
  assert.match(page, /if \(!actionReason\.trim\(\)\) return;/);
});
