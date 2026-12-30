// SCR-048 판매 중지된 공연의 정산 보류 수(ADR-0123). 이 공연의 회차에서 판매 중지로 멈춘 것만 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../../shared/lib/test-render.mjs';

const { heldStatementsText } = await import('./held-statements.ts');
const held = (eventId, holdReason = 'SALE_SUSPENDED') => ({ eventId, holdReason });

test('SCR-048 정산 보류 ① 다른 공연의 보류와 다른 까닭의 보류는 세지 않는다', () => {
  assert.equal(heldStatementsText({ items: [held('e1'), held('e2'), held('e1', 'KYC'), held('e9')], nextCursor: null }, ['e1', 'e2']), '지금 보류한 정산서 2건');
});

test('SCR-048 정산 보류 ② 뒤에 더 있으면 이상이라고 적고, 없거나 아직 모르면 아무것도 적지 않는다', () => {
  assert.equal(heldStatementsText({ items: [held('e1')], nextCursor: 'c' }, ['e1']), '지금 보류한 정산서 1건 이상');
  assert.equal(heldStatementsText({ items: [], nextCursor: null }, ['e1']), null);
  assert.equal(heldStatementsText(undefined, ['e1']), null);
});
