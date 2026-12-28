// F-06-3 S3 SCR-046 정산서 수기 조정 양식·카드 배선 시험(F-06-3 GAT-290, settlement §4.3·§9, d5 §7.7,
// docs/review/plans/F-06-3-s3.md §5·§6 '콘솔 배선').
// 이 저장소의 콘솔 시험은 서버 렌더 하네스 없이 모델 단위 + 소스 배선으로 한다. 실제 렌더·눈으로 보는 확인은 T4 브라우저다.
// 생성 호출만 쓰는지, 본문에 disputeId가 없는지, 승인 재인증·철회 숨김·민감 칸 0건을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalSource, partSource } from './approval-source.mjs';

const read = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const form = partSource('adjustmentForm');
const connected = approvalSource();
const decision = read('./SettlementAdjustmentDecision.tsx');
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
  assert.match(form, /const EVIDENCE_NOTE_MAX = 2_000;/);
  assert.match(form, /maxLength=\{EVIDENCE_NOTE_MAX\}/);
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
  assert.match(form, /setUncertain\(true\);\s*setNotice\(\{ tone: 'bad', text: outcome\.text \}\)/);
  assert.ok(model.includes('요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.'));
});

test('F-06-3 S3 ⑤ 상세는 SETTLEMENT_ADJUSTMENT일 때만 targetRef로 브리프를 읽고 카드에 넘긴다', () => {
  assert.match(connected, /case 'SETTLEMENT_ADJUSTMENT':\s*return <SettlementAdjustmentDecision /);
  assert.match(decision, /useSettlementBrief\(view\.targetRef\)/);
  assert.match(connected, /useQuery\(\{ \.\.\.settlementBriefQuery\(/);
  assert.match(read('../model/settlement-brief-query.ts'), /getOpsSettlementApprovalBrief\(statementId/);
  assert.match(connected, /targetRef/);
  assert.match(connected, /brief=\{brief\}/);
  assert.match(connected, /briefState=\{briefState\}/);
  assert.match(connected, /onReloadBrief=\{/);
});

test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ⑥ 카드는 ApprovalFacts(상태 배지)·사유 코드 라벨·여섯 금액 줄을 그리고 민감 칸을 그리지 않는다', () => {
  const card = sliceFunction(cards, 'SettlementAdjustmentCard');
  assert.ok(card.length > 0, 'SettlementAdjustmentCard 함수가 없다');
  assert.match(card, /<ApprovalFacts/);
  assert.match(card, /adjustmentReasonLabel\(/);
  for (const label of ['판매 대금', '환급', '중개수수료', '수수료 부가세', '상계', '지급액']) assert.ok(card.includes(label), label);
  for (const key of ['pg', 'pgStore', 'payoutBankCode', 'payoutAccountLast4', 'payoutBatchId', 'excludedPayments']) {
    assert.doesNotMatch(card, new RegExp(`\\b${key}\\b`), key);
  }
  assert.doesNotMatch(card, /dangerouslySetInnerHTML/);
});

test('F-06-3 S3 ⑦ 정산 조정에는 [철회]를 그리지 않고 승인은 ReauthDialog(act="APPROVAL")로 한다', () => {
  // 서버 ApprovalRouter.withdraw가 이 종류를 받지 않는다. 정산 조정은 제 판단 판으로만 가고(⑤) 그 판에는 철회가 없다
  assert.ok(decision.length > 0, 'SettlementAdjustmentDecision.tsx가 없다');
  assert.doesNotMatch(decision, /withdraw|철회/i);
  assert.match(connected, /act="APPROVAL"/);
  assert.match(connected, /<ReauthDialog /);
  // 카드 밖 주석·다른 카드가 아니라 정산 조정 카드 안만 본다
  const card = sliceFunction(cards, 'SettlementAdjustmentCard');
  assert.ok(card.length > 0, 'SettlementAdjustmentCard 함수가 없다');
  assert.doesNotMatch(card, /철회|createOpsApprovalRequestWithdrawal|withdraw/);
});

test('F-06-3 S3 ⑧ 빈·불러오는 중·실패 상태의 role과 문구, 브리프 없이 승인 금지를 보인다', () => {
  for (const text of ['정산서를 불러오는 중…', '정산서 다시 불러오기', '정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.']) {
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

// 양식을 cs_lead에게만 그리는지(MQ-04)는 approval-desk.test.mjs가, 다른 정산서의 금액으로 승인하지 않기·끝난 뒤 다시 읽기(MQ-05·06)는 approval-decisions.test.mjs가 눌러 본다.

test('GAT-290 ① 휴대폰에서는 조정 요청 양식 대신 안내 카드를 그 자리에 둔다(d5 §3.9, BC-14)', () => {
  assert.match(form, /useLayout\(\) === 'phone' \? <BigScreenNote what="정산서 수기 조정 요청은 태블릿이나 데스크톱에서 합니다" \/> : <AdjustmentForm \/>/);
  assert.equal(form.split('<AdjustmentForm />').length, 2, '양식을 그리는 곳은 한 곳뿐이다');
});

test('GAT-290 ② 요청자에게는 승인할 수 없는 까닭을 먼저 보인다(d5 §7.7 ③, BC-09)', async () => {
  const { adjustmentApproveWhy } = await import('../model/live.ts');
  const view = { canApprove: true, requestedBy: { adminAccountId: 'a-1', displayName: null, role: 'cs_lead' } };
  const self = { accountId: 'a-1', role: 'cs_lead' };
  for (const brief of [true, false]) assert.equal(adjustmentApproveWhy(view, self, brief), '요청한 분은 승인할 수 없습니다');
  const other = { accountId: 'a-2', role: 'commander' };
  assert.match(adjustmentApproveWhy(view, other, true), /^승인하면 다시 인증하는 창이 열리고/);
  assert.match(adjustmentApproveWhy({ ...view, canApprove: false }, other, true), /요청하지 않은 commander만/);
  assert.match(adjustmentApproveWhy(view, other, false), /금액 항목을 불러오지 못해/);
  assert.match(adjustmentApproveWhy(view, null, true), /^승인하면 다시 인증하는 창이 열리고/);
  assert.match(connected, /id="sa-approve-why"[\s\S]{0,80}adjustmentApproveWhy\(view, actor, briefMatchesTarget\)/);
});

test('GAT-290 ③ 양식 머리에 이의가 있는 조정을 어디서 하는지 적는다(d5 §7.7, BC-01)', () => {
  assert.match(form, /파트너 이의가 없는 정산서를 고칠 때 씁니다\. 이의를 받아들인 조정은 CS 처리함의/);
});
