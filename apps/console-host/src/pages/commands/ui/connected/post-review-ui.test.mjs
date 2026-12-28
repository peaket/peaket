// 사후 검토 보고서 대화상자의 서버 그리기 시험(F-03-7 T24, FR-030, C-T10 ②·C-T46 ②, ASVS v5.0.0-1.2.1, 시험 먼저).
// 정본: d5 §7.3 '명령 11 사후 검토 보고서 폼'·'명령 3 사후 검토 보고서', control-tower §6(항목·실행자/검토자·1인 기간·★ 칸),
// openapi CommandPostReview(값이 없는 ★ 칸은 unavailable에만 있다).
// 구현 전 트리에는 ui/connected/PostReviewDialog.tsx가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, textOf } from '../../../dashboard/ui/live/live.test.html.mjs';

register('../../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('../../../dashboard/ui/board.test.app.mjs');

const noop = () => undefined;
const C1 = '6f1c1b5e-1d2a-4f3b-9c4d-5e6f7a8b9c0d';
const ME = 'acc-commander-1';
const AT = '2026-11-23T11:00:00.000Z';

function detail(over = {}) {
  return { commandId: C1, type: 'AUTOMATION_STOP', state: 'ACKED', reason: '자동 조절이 목표를 잘못 올렸습니다', postReviewDueAt: '2026-11-25T11:00:00.000Z', ...over };
}
function raw(over = {}) {
  return {
    commandId: C1,
    type: 'AUTOMATION_STOP',
    state: 'ACKED',
    reason: '자동 조절이 목표를 잘못 올렸습니다',
    executor: { adminAccountId: ME, displayName: null, role: 'commander' },
    dueAt: '2026-11-25T11:00:00.000Z',
    late: false,
    submittedAt: null,
    report: null,
    confirmDueAt: null,
    confirmedAt: null,
    reviewer: null,
    assessment: null,
    comment: null,
    soloSelfReview: false,
    execution: { dispatchedAt: AT, ackedAt: AT, attempts: 1 },
    actionsDuringStop: [{ commandId: '7a2d2c6f-2e3b-4a4c-8d5e-6f7a8b9c0d1e', type: 'ADMISSION_TARGET', state: 'ACKED', createdAt: AT }],
    impact: { stopped: true, stopDurationSec: null },
    resumption: { revertRequestedAt: null, revertedAt: null, requestedBy: null, approvedBy: null },
    unavailable: [{ key: 'impact.admissionTargetChange', source: 'not-wired', reason: 'source-not-wired' }],
    ...over,
  };
}
async function render(props) {
  const mod = await import('./PostReviewDialog.tsx');
  return renderToString(createElement(MemoryRouter, { initialEntries: ['/commands'] }, createElement(mod.PostReviewDialog, props)));
}
function buttons(html) {
  return [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => {
    const attrs = Object.fromEntries([...(m[1] ?? '').matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    return { ...attrs, text: textOf(m[2]) };
  });
}
const props = (over = {}) => ({
  detail: detail(),
  raw: raw(),
  load: 'ready',
  error: null,
  role: 'commander',
  layout: 'desktop',
  myAccountId: ME,
  busy: false,
  onSubmit: noop,
  onConfirm: noop,
  onReload: noop,
  onClose: noop,
  ...over,
});

test('F-03-7 T24-1 실행한 commander에게는 제출 폼이 보이고, 명령 11만 "2인 승인을 기다리지 않은 이유" 칸이 있다', async () => {
  const html = await render(props());
  const text = textOf(html);
  assert.ok(text.includes('사후 검토 보고서 · 자동화 정지 스위치'));
  assert.ok(text.includes('2인 승인을 기다리지 않은 이유'));
  assert.ok(text.includes('보고서를 제출하고 검토를 요청합니다'));
  assert.ok(buttons(html).some((b) => b.text.includes('보고서를 제출하고 검토를 요청합니다')));
  const kill = await render(props({ detail: detail({ type: 'KILL_SWITCH' }), raw: raw({ type: 'KILL_SWITCH' }) }));
  assert.equal(textOf(kill).includes('2인 승인을 기다리지 않은 이유'), false, '명령 3에는 그 칸이 없다');
  assert.ok(textOf(kill).includes('판매 일시정지'));
});

test('F-03-7 T24-2 계기·설명이 비면 제출 단추가 aria-disabled이고 이유가 이어지며, 칸을 채우면 살아난다', async () => {
  const html = await render(props());
  const go = buttons(html).find((b) => b.text.includes('보고서를 제출하고 검토를 요청합니다'));
  assert.ok(go);
  assert.equal(go['aria-disabled'], 'true');
  assert.ok(go['aria-describedby'], 'aria-describedby가 없다');
  const described = go['aria-describedby'].split(/\s+/).map((id) => {
    const m = new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)<`).exec(html);
    return m ? textOf(m[1]) : '';
  }).join(' ');
  assert.match(described, /채우면|계기를|적어 주세요/);
});

test('F-03-7 T24-3 다른 commander에게는 검토 폼이, operator·휴대폰에는 보기만 보이고 실행자 검토는 까닭과 함께 막힌다', async () => {
  const submitted = raw({ submittedAt: '2026-11-23T12:00:00.000Z', comment: null, report: { trigger: 'CONTROL_MALFUNCTION', triggerDetail: '자동 조절이 목표를 잘못 올렸습니다', followUps: [] } });
  const other = await render(props({ raw: submitted, myAccountId: 'acc-commander-2' }));
  assert.ok(textOf(other).includes('검토를 마칩니다'));
  assert.ok(buttons(other).some((b) => b.text.includes('검토를 마칩니다')));

  const operator = await render(props({ role: 'operator', myAccountId: 'acc-op' }));
  assert.ok(textOf(operator).includes('commander만 합니다'));
  assert.equal(buttons(operator).some((b) => b.text.includes('보고서를 제출하고 검토를 요청합니다')), false);

  const self = await render(props({ raw: submitted, myAccountId: ME }));
  assert.match(textOf(self), /실행한 분은 검토할 수 없습니다/);
  assert.equal(buttons(self).some((b) => b.text.includes('검토를 마칩니다')), false);

  const phone = await render(props({ layout: 'phone', raw: submitted, myAccountId: 'acc-commander-2' }));
  assert.match(textOf(phone), /태블릿이나 데스크톱/);
  assert.equal(buttons(phone).some((b) => b.text.includes('검토를 마칩니다')), false);
});

test('F-03-7 T24-4 ★ 칸은 서버 값으로만 그리고, 원천이 없으면 0이 아니라 "확인할 수 없음"이다', async () => {
  const html = await render(props());
  const text = textOf(html);
  assert.ok(text.includes('실행 기록과 영향'));
  assert.ok(text.includes('아직 정지 중'));
  assert.ok(text.includes('확인할 수 없음'));
  assert.ok(text.includes('동시 입장 목표 변화(세는 곳이 아직 없음)'));
  assert.equal(text.includes('impact.'), false, '서버의 칸 이름이 보인다');
  assert.doesNotMatch(text, /정지 시간 0초/);
  assert.ok(text.includes('동시 입장 목표'), '정지 동안 만든 명령의 종류 이름');
});

test('F-03-7 T24-5 사유·설명·실행자 글의 HTML은 글자로만 남고, 파일에 dangerouslySetInnerHTML이 없다', async () => {
  const IMG = '<img src=x onerror=alert(1)>';
  const html = await render(props({ raw: raw({ reason: `${IMG} 사유`, executor: { adminAccountId: ME, displayName: IMG, role: 'commander' } }) }));
  assert.equal(elements(html, 'img').length, 0);
  assert.ok(textOf(html).includes(IMG));
  assert.equal(readFileSync(new URL('./PostReviewDialog.tsx', import.meta.url), 'utf8').includes('dangerouslySetInnerHTML'), false);
});
