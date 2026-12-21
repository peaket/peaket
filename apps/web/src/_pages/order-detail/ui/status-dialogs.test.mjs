// 상태 알림 대화상자(주문 취소)는 상태 아이콘과 기본 대화상자 단추 배치를 쓴다.
// 휴대폰 시트에서는 세로로 쌓고, 태블릿·데스크톱 대화상자에서는 가로 역순(취소 왼쪽·위험 행동 오른쪽)으로 오른쪽 끝에 모은다.
// 정본: packages/ds/src/components/Dialog/Dialog.tsx, docs/design/d2-design-system.md CMP-020 §3.4.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('SCR-055 주문 취소 상태 대화상자는 상태 아이콘과 기본 대화상자 단추 배치를 쓴다', () => {
  const src = read('./GoodsDialogs.tsx');
  const start = src.indexOf('export function OrderCancel');
  assert.ok(start >= 0);
  const block = src.slice(start, src.indexOf('export function', start + 10) === -1 ? undefined : src.indexOf('export function', start + 10));
  assert.match(block, /icon="alert"/);
  assert.match(block, /actions=\{\s*<div className=\{ACTIONS\}>[\s\S]*webModalButtonClass\('danger'\)[\s\S]*webModalButtonClass\('ghost'\)[\s\S]*<\/div>\s*\}/);
  assert.doesNotMatch(block, /is-status-actions/);
});
