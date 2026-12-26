// 승인 업무의 목록·상세·판단 판을 이루는 원본을 이어 읽는다(시험 전용). 판단 판을 나누거나 합쳐도 배선 시험이 같은 것을 보게 한다.
// 공용 pageSource와 다른 점: 이 폴더에는 제 생성 호출을 따로 가진 화면·양식(아래 이름)이 함께 있어, '보내는 곳은 하나'를 보려면 빼야 한다. 그것들은 시험이 따로 읽는다.
import { readdirSync, readFileSync } from 'node:fs';

const READ_APART = /^(?:board-.*|Page|Fraud.*|PaymentToolsPanel|PaymentOpsCard|SettlementAdjustmentForm|cards|BookingRestriction(?:Card|Actions)|ContractApproval(?:Card|Actions))\.tsx$/;

/** @returns {string} */
export function approvalSource() {
  const ui = readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.tsx') && !READ_APART.test(f)).map((f) => `./${f}`);
  const model = readdirSync(new URL('../model/', import.meta.url)).filter((f) => /^use-.*\.ts$/.test(f) || f === 'decision-failure.ts').map((f) => `../model/${f}`);
  return [...ui, ...model].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).join('\n');
}
