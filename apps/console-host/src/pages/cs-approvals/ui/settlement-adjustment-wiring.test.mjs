// F-06-3 S3 SCR-046 정산서 수기 조정 양식·카드 배선 시험(F-06-3 GAT-290, settlement §4.3·§9, d5 §7.7,
// docs/review/plans/F-06-3-s3.md §5·§6 '콘솔 배선').
// 이 저장소의 콘솔 시험은 서버 렌더 하네스 없이 모델 단위 + 소스 배선으로 한다. 실제 렌더·눈으로 보는 확인은 T4 브라우저다.
// 생성 호출만 쓰는지, 본문에 disputeId가 없는지, 승인 재인증·철회 숨김·민감 칸 0건을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const form = read('./SettlementAdjustmentForm.tsx');
const connected = read('./ConnectedPage.tsx');
const cards = read('./cards.tsx');
const model = read('../model/settlement-adjustment.ts');
const live = read('../model/live.ts');
const ops = read('../../../../../../packages/api-client/src/gen/endpoints/ops/ops.ts');
const operations = read('../../../../../../packages/api-client/src/gen/operations.ts');
const generatedModel = read('../../../../../../packages/api-client/src/gen/model/settlementApprovalBrief.ts');

const EIGHT = ['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'];
/** `export function <name>` 하나의 본문만 자른다. 다음 함수 이름(ContractTermsCard 등)에 기대지 않는다. */
const sliceFunction = (src, name) => {
  const marker = `export function ${name}`;
  const start = src.indexOf(marker);
  if (start < 0) return '';
  const rest = src.slice(start + marker.length);
  const next = rest.search(/\nexport (?:function|const|async function) /);
  return next < 0 ? src.slice(start) : src.slice(start, start + marker.length + next);
};

test('F-06-3 S3 ① 양식은 생성 호출 getOpsSettlementApprovalBrief·createOpsSettlementAdjustment만 쓰고 fetch를 만들지 않는다', () => {
  assert.match(form, /(?:import\('@peaket\/api-client\/endpoints\/ops'\)|from '@peaket\/api-client\/endpoints\/ops')/);
  assert.match(form, /getOpsSettlementApprovalBrief\(/);
  assert.match(form, /createOpsSettlementAdjustment\(/);
  assert.doesNotMatch(form, /\bfetch\s*\(/);
  assert.doesNotMatch(form, /XMLHttpRequest|EventSource|WebSocket/);
  assert.doesNotMatch(model, /\bfetch\s*\(/);
});

test('F-06-3 S3 ② 정산서 ID·[불러오기]·사유 셋·금액(±)·근거 메모(2,000자)·[조정 요청]·힌트가 있다', () => {
  for (const text of [
    '정산서 ID',
    '불러오기',
    '원장 오류 정정',
    '계약 수수료율 정정',
    '합의한 차감',
    '금액(±)',
    '근거 메모',
    '조정 요청',
    '정산서 ID는 조정을 맡긴 operator·commander에게서 받습니다',
    '정산서 ID를 넣고 [불러오기]를 누르면 그 정산서의 금액 항목과 상태를 봅니다.',
    '확인한 증빙과 근거를 적어 주세요. 팬 개인정보는 적지 않습니다',
  ]) {
    assert.ok(form.includes(text), text);
  }
  assert.ok(form.includes('+는 지급 늘림'));
  assert.match(form, /[-−]는 줄임/);
  assert.match(form, /maxLength=\{?2_?000\}?/);
});

test('F-06-3 S3 ③ 제출 본문은 amount·reasonCode·evidenceNote뿐이고 disputeId가 없으며 Idempotency-Key를 싣는다', () => {
  const at = form.indexOf('createOpsSettlementAdjustment(');
  assert.ok(at >= 0);
  const call = form.slice(at, at + 1_200);
  for (const key of ['amount', 'reasonCode', 'evidenceNote']) assert.match(call, new RegExp(key));
  assert.doesNotMatch(form, /disputeId/);
  assert.match(form, /['"]idempotency-key['"]/i);
  assert.match(form, /submissionKeyOf\(/);
});

test('F-06-3 S3 ④ 성공하면 /cs/approvals/{approvalId}로 이동하고 접수 불확실 안내를 남긴다', () => {
  assert.match(form, /navigate\(`\/cs\/approvals\/\$\{[^}]+\}`\)|navigate\('\/cs\/approvals\/' \+/);
  assert.ok(form.includes('조정 요청을 만들었습니다. commander가 승인하면 적용됩니다.'));
  assert.ok(form.includes('요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.'));
});

test('F-06-3 S3 ⑤ 상세는 SETTLEMENT_ADJUSTMENT일 때만 targetRef로 브리프를 읽고 카드에 넘긴다', () => {
  // 정확한 식이 아니라 뜻을 본다: isSettlementAdjustment(view) 도우미와 직접 비교를 모두 받는다
  assert.match(connected, /(?:isSettlement[A-Za-z]*(?:\([^)]*\))?|view\??\.kind === 'SETTLEMENT_ADJUSTMENT')/);
  assert.match(connected, /getOpsSettlementApprovalBrief\(/);
  assert.match(connected, /targetRef/);
  assert.match(connected, /brief=\{brief\}/);
  assert.match(connected, /briefState=\{briefState\}/);
  assert.match(connected, /onReloadBrief=\{/);
});

test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ⑥ 카드는 ApprovalSummary(상태 배지)·사유 코드 라벨·여섯 금액 줄을 그리고 민감 칸을 그리지 않는다', () => {
  const card = sliceFunction(cards, 'SettlementAdjustmentCard');
  assert.ok(card.length > 0, 'SettlementAdjustmentCard 함수가 없다');
  assert.match(card, /ApprovalSummary/);
  assert.match(card, /adjustmentReasonLabel\(/);
  for (const label of ['판매 대금', '환급', '중개수수료', '수수료 부가세', '상계', '지급액']) assert.ok(card.includes(label), label);
  for (const key of ['pg', 'pgStore', 'payoutBankCode', 'payoutAccountLast4', 'payoutBatchId', 'excludedPayments']) {
    assert.doesNotMatch(card, new RegExp(`\\b${key}\\b`), key);
  }
  assert.doesNotMatch(card, /dangerouslySetInnerHTML/);
});

test('F-06-3 S3 ⑦ 정산 조정에는 [철회]를 그리지 않고 승인은 ReauthDialog(act="APPROVAL")로 한다', () => {
  // 화면은 정산 조정을 철회 가능 분기에서 빼야 한다(서버 ApprovalRouter.withdraw가 이 종류를 받지 않는다).
  // 직접 비교와 isSettlementAdjustment(view) 도우미를 모두 받는다.
  const hidesWithdraw = /(?:isSettlement[A-Za-z]*|SETTLEMENT_ADJUSTMENT)[^\n]{0,200}(?:withdraw|철회)|(?:withdraw|철회)[^\n]{0,200}(?:isSettlement[A-Za-z]*|SETTLEMENT_ADJUSTMENT)/.test(connected);
  assert.equal(hidesWithdraw, true, '정산 조정 철회 숨김 분기가 없다');
  assert.match(connected, /act="APPROVAL"/);
  assert.match(connected, /<ReauthDialog /);
  // 카드 밖 주석·다른 카드가 아니라 정산 조정 카드 안만 본다
  const card = sliceFunction(cards, 'SettlementAdjustmentCard');
  assert.ok(card.length > 0, 'SettlementAdjustmentCard 함수가 없다');
  assert.doesNotMatch(card, /철회|createOpsApprovalRequestWithdrawal|withdraw/);
});

test('F-06-3 S3 ⑧ 빈·불러오는 중·실패 상태의 role과 문구, 브리프 없이 승인 금지를 보인다', () => {
  for (const text of ['정산서를 불러오는 중…', '[다시 불러오기]', '정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.']) {
    assert.ok((form + connected + cards).includes(text), text);
  }
  assert.match(form + connected + cards, /role="status"/);
  assert.match(form + connected + cards, /role="alert"/);
  assert.match(form + connected, /aria-describedby/);
});

test('F-06-3 S3 ⑨ 양식·카드·모델은 dangerouslySetInnerHTML과 브라우저 저장소를 쓰지 않는다', () => {
  for (const [name, src] of [
    ['form', form],
    ['connected', connected],
    ['cards', cards],
    ['model', model],
    ['live', live],
  ]) {
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, name);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB/, name);
  }
});

test('F-06-3 S3 ⑩ 생성 getOpsSettlementApprovalBrief와 operations.ts GET 항목이 있다', () => {
  assert.match(ops, /export const getOpsSettlementApprovalBrief = async/);
  const at = operations.indexOf('getOpsSettlementApprovalBrief:');
  assert.ok(at >= 0);
  const entry = operations.slice(at, operations.indexOf('\n', at));
  assert.match(entry, /method: "GET"/);
  assert.match(entry, /path: "\/v1\/ops\/settlements\/\{statementId\}\/approval-brief"/);
  assert.match(entry, /host: "ops-api"/);
  assert.match(entry, /kind: "read"/);
  assert.match(entry, /cookie: true/);
  // 화면이 기본 fetch 캐시에 기대지 않는다(계획 §3.2). 생성 클라이언트는 이 metadata로 cache: 'no-store'를 싣는다
  assert.match(entry, /cache: "no-store"/);
  // 브리프 생성 모델이 여덟 칸을 준다(생성물이 아직 없으면 빈 글이라 실패한다)
  assert.ok(generatedModel.length > 0);
  for (const key of EIGHT) assert.ok(generatedModel.includes(key), key);
});
