// 승인 업무 화면을 이루는 원본을 이어 읽는다(시험 전용). 부품을 나누거나 합쳐도 배선 시험이 같은 것을 보게 한다.
// 공용 pageSource와 다른 점: 이 폴더에는 제 생성 호출을 따로 가진 화면·양식(아래 PARTS)이 함께 있어, 승인 판의 '보내는 곳은 하나'를 보려면 나눠 읽어야 한다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/** 제 읽기·쓰기를 스스로 갖는 자리. 부품(ui)과 훅(model)의 이름으로 가른다 */
const PARTS = {
  fraud: { entry: 'FraudApprovalPage.tsx', ui: /^Fraud(?!ActionPanel\b).*\.tsx$/, model: /^use-fraud-.*\.ts$/ },
  paymentTools: { entry: 'PaymentToolsPanel.tsx', ui: /^Payment(?:ToolsPanel|Lookup.*|Request.*)\.tsx$/, model: /^use-payment-.*\.ts$/ },
  adjustmentForm: { entry: 'SettlementAdjustmentForm.tsx', ui: /^(?:SettlementAdjustmentForm|AdjustmentBrief)\.tsx$/, model: /^use-adjustment-.*\.ts$/ },
};
/** 승인 판도 위 자리도 아닌 것: 디자인 보드와 그 부품, 미리보기 껍데기, 시험이 따로 읽는 카드 */
const READ_APART = /^(?:board-.*|Page|FraudActionPanel|PaymentOpsCard|cards|BookingRestriction(?:Card|Actions)|ContractApproval(?:Card|Actions))\.tsx$/;

const UI = new URL('./', import.meta.url);
const MODEL = new URL('../model/', import.meta.url);
const filesIn = (dir, pick) => readdirSync(dir).filter(pick).map((f) => readFileSync(new URL(f, dir), 'utf8').replaceAll('\r\n', '\n'));
const inPart = (kind, file) => Object.values(PARTS).some((part) => part[kind].test(file));

/**
 * 목록·상세·판단 판
 * @returns {string}
 */
export function approvalSource() {
  return [
    ...filesIn(UI, (f) => f.endsWith('.tsx') && !READ_APART.test(f) && !inPart('ui', f)),
    ...filesIn(MODEL, (f) => (/^use-.*\.ts$/.test(f) && !inPart('model', f)) || f === 'decision-failure.ts'),
  ].join('\n');
}

/**
 * 제 읽기·쓰기를 가진 자리 하나
 * @param {keyof typeof PARTS} name
 * @returns {string}
 */
export function partSource(name) {
  const { entry, ui, model } = PARTS[name];
  assert.ok(readdirSync(UI).includes(entry), `${entry}가 없다`);
  return [...filesIn(UI, (f) => ui.test(f)), ...filesIn(MODEL, (f) => model.test(f))].join('\n');
}
