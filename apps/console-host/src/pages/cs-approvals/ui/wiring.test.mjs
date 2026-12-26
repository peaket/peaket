// SCR-046 승인 업무 화면의 배선 시험(F-06-3 GAT-290·GAT-300, 시험 담당, 2026-11-26).
// 정본: docs/features/transfer-refund.md §7.2, docs/features/settlement.md §9(정산 조정 카드), d5 §7.7,
// docs/frontend.md §2.2(생성 호출만), docs/security/asvs/transfer-refund.md(글자 노드·저장소 0).
// 서버와 실제로 주고받는 흐름은 구현 뒤 ops-svc 화면 연결 시험이 본다. 이 파일은 화면 소스가 그 호출만 쓰는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalSource } from './approval-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const connected = approvalSource();
const cards = read('./cards.tsx');
const model = read('../model/live.ts');
const router = read('../../../app/router.tsx');
const ops = read('../../../../../../packages/api-client/src/gen/endpoints/ops/ops.ts');
const operations = read('../../../../../../packages/api-client/src/gen/operations.ts');
const count = (src, re) => (src.match(re) ?? []).length;
/** `export function <name>` 하나의 본문만 자른다. 다음 함수 이름에 기대지 않는다. */
const sliceFunction = (src, name) => {
  const marker = `export function ${name}`;
  const start = src.indexOf(marker);
  if (start < 0) return '';
  const rest = src.slice(start + marker.length);
  const next = rest.search(/\nexport (?:function|const|async function) /);
  return next < 0 ? src.slice(start) : src.slice(start, start + marker.length + next);
};
/** `const { a, b } = …` 목록에서 타입 표시와 alias를 걷어내고 이름만 더한다. */
const addOpsNames = (names, list) => {
  for (const raw of list.split(',')) {
    const part = raw.trim();
    if (!part || part.startsWith('type ')) continue;
    const local = part.includes(' as ') ? part.split(' as ').pop().trim() : part;
    if (/^\w+$/.test(local)) names.add(local);
  }
};
/**
 * `ConnectedPage`가 ops 생성 모듈에서 가져와 부르는 이름을 모은다. RV-07:
 * `await ops()` 파괴 할당뿐 아니라 직접 `await import(...)`, 정적 named import, client 변수의 멤버 호출까지 읽는다.
 * 이름 집합은 그대로 deepEqual로 비교하므로 새 호출이 늘면 실패한다.
 */
const opsCallsOf = (src) => {
  const names = new Set();
  const clients = new Set(['ops']);
  for (const m of src.matchAll(/const \{([^}]+)\} = await ops\(\)/g)) addOpsNames(names, m[1]);
  for (const m of src.matchAll(/const (\w+) = await ops\(\)/g)) clients.add(m[1]);
  for (const m of src.matchAll(/const (\w+) = await import\('@peaket\/api-client\/endpoints\/ops'\)/g)) clients.add(m[1]);
  for (const m of src.matchAll(/import \{([^}]+)\} from '@peaket\/api-client\/endpoints\/ops'/g)) addOpsNames(names, m[1]);
  for (const client of clients) {
    for (const m of src.matchAll(new RegExp(`const \\{([^}]+)\\} = ${client}\\b`, 'g'))) addOpsNames(names, m[1]);
    for (const m of src.matchAll(new RegExp(`${client}\\.(\\w+)\\(`, 'g'))) names.add(m[1]);
  }
  return [...names].sort();
};

test('화면은 생성 호출 여섯과 세션 읽기만 쓰고 fetch를 만들지 않는다', () => {
  const used = opsCallsOf(connected);
  assert.deepEqual(used, [
    'createOpsApprovalRequestApproval',
    'createOpsApprovalRequestRejection',
    'createOpsApprovalRequestWithdrawal',
  ]);
  // 읽기 셋은 서버 값 캐시의 질의로 부른다(docs/frontend.md §3.1.1)
  assert.match(connected, /useQuery\(\{ \.\.\.approvalQuery\(approvalId\)/);
  assert.match(connected, /useQuery\(\{ \.\.\.approvalsQuery\(\{ limit: 100 \}\)/);
  assert.match(connected, /useQuery\(\{ \.\.\.settlementBriefQuery\(/);
  const queries = read('../../../shared/api/approvals-query.ts') + read('../model/settlement-brief-query.ts');
  assert.deepEqual([...queries.matchAll(/\bops\.(\w+)\(/g)].map((m) => m[1]).sort(), ['getOpsApprovalRequest', 'getOpsSettlementApprovalBrief', 'listOpsApprovalRequests']);
  assert.match(connected, /useOpsSession\(\)/);
  assert.match(connected, /const ops = \(\) => import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.doesNotMatch(connected, /\bfetch\s*\(/);
  assert.doesNotMatch(connected, /XMLHttpRequest|EventSource|WebSocket/);
  assert.match(read('../../../shared/api/ops-read.ts'), /ensureConsoleApi\(\)/);
  for (const name of ['createOpsApprovalRequestApproval', 'createOpsApprovalRequestRejection', 'createOpsApprovalRequestWithdrawal']) {
    assert.match(ops, new RegExp(`export const ${name} = async`));
  }
  assert.match(operations, /createOpsApprovalRequestApproval: \{[^}]*method: "POST",path: "\/v1\/ops\/approval-requests\/\{approvalId\}\/approvals"/);
});

test('승인·반려·철회는 한 곳에서만 보내고 처리 중에는 다시 보내지 않으며 판을 If-Match로 싣는다', () => {
  assert.equal(count(connected, /createOpsApprovalRequestApproval\(/g), 1);
  assert.equal(count(connected, /createOpsApprovalRequestRejection\(/g), 1);
  assert.equal(count(connected, /createOpsApprovalRequestWithdrawal\(/g), 1);
  assert.match(connected, /if \(busy\) return/);
  assert.match(connected, /setBusy\(true\)/);
  assert.match(connected, /finally \{\s*setBusy\(false\)/);
  assert.ok(count(connected, /['"]If-Match['"]: ifMatchOf\(/g) >= 1);
});

test('1·2인 배지와 증빙 확인 사실을 싣고 종류별 카드를 그린다', () => {
  assert.match(connected, /quorumLabel\(/);
  assert.match(connected, /evidenceOf\(/);
  assert.match(cards, /SYSTEM_FAULT_REFUND/);
  assert.match(cards, /MINOR_CONTRACT_CANCEL/);
  assert.match(cards, /TRANSFER_RECLAIM/);
});

test('승인은 재인증 토큰을 머리로 보내고 요청자·비commander에게는 단추를 잠근다', () => {
  assert.match(connected, /'X-Reauth-Token': reauthToken,/);
  // 모든 종류가 재인증 대화상자를 거친다. 토큰을 글자로 넣는 칸은 없다(R-T13 승인 직전 재인증)
  assert.match(connected, /if \(!reauthToken\) \{\s*setReauthOpen\(true\);\s*return;/);
  assert.doesNotMatch(connected, /재인증 토큰\s*<input|setToken/);
  assert.match(connected, /canAct\(/);
  assert.match(connected, /cardActionsOf\(view, actor \?/);
  assert.match(connected, /if \(!contractActions\.canApprove\) return;/);
  assert.match(connected, /if \(busy \|\| !contractActions\.canReject\) return;/);
  assert.match(connected, /if \(!permissions\.withdraw\) return;/);
  assert.match(connected, /if \(!canWithdraw\) return;/);
  // 계약 카드는 승인 전에 재인증 대화상자를 열고, 값 표와 승인 부품을 쓴다
  assert.match(connected, /<ReauthDialog /);
  assert.match(connected, /<ContractApprovalActions/);
  assert.match(connected, /<ApprovalCard view=\{view\} \/>/);
});

test('정산 조정 카드는 금액·사유·정산서 ID만 보이고 결제사·계좌는 보이지 않는다', () => {
  const card = cards.slice(cards.indexOf('SETTLEMENT_ADJUSTMENT'));
  assert.ok(card.length > 0);
  assert.match(card, /targetRef/);
  assert.match(card, /amount/);
  assert.match(card, /reasonText/);
  assert.doesNotMatch(cards, /pgStore|pgName|bankAccount|accountNumber|payerName|phone/);
});

test('지급 카드는 payeeDigest가 있으면 64자만 보이고 아니면 지문 없음으로 둔다', () => {
  assert.match(cards, /payeeDigestOf\(/);
  assert.match(cards, /digestMatches\(/);
  assert.match(cards, /'지급 대상이 바뀌었습니다/);
});

test('서버 글은 글자 노드로만 그리고 브라우저 저장소에 승인 값을 남기지 않는다', () => {
  assert.doesNotMatch(connected, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(cards, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(connected, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(model, /localStorage|sessionStorage|indexedDB/);
});

test('상세 경로가 라우터에 있다', () => {
  assert.match(router, /cs\/approvals\/:approvalId/);
  assert.match(router, /path: 'cs\/approvals',[^\n]*Component: m\.ConnectedPage/);
});

test('F-07-4 T2 SCR-046은 판매 중지·재개 승인은 운영 명령 화면에서 한다고 안내하고 승인 대기로 바로 가는 링크를 둔다', () => {
  assert.match(connected, /판매 중지·재개 승인은 운영 명령 화면에서 합니다/);
  assert.match(connected, /to="\/commands\?state=PENDING_APPROVAL"/);
  assert.match(connected, /운영 명령 승인 열기/);
});

test('F-04-15 부정 예매 조치 승인은 사건 요약·대상 줄이기 화면으로 넘긴다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(connected, /view\?\.kind === 'FRAUD_ACTION'/);
  assert.match(connected, /<FraudApprovalPage approvalId=\{view\.approvalId\}/);
  assert.match(fraudPage, /mapFraudSummary\(/);
  assert.match(fraudPage, /summaryTargets\(/);
  assert.match(fraudPage, /fraudApprovalBody\(/);
  assert.match(fraudPage, /summaryViewedAt/);
  assert.doesNotMatch(fraudPage, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(fraudPage, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(fraudPage, /entities\/fraud-case/);
  // 승인자는 조사 경로를 부르지 않고 생성된 ops 호출만 쓴다(d5 §7.7)
  assert.match(fraudPage, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.doesNotMatch(fraudPage, /endpoints\/investigations|\/v1\/ops\/fraud-cases/);
  assert.doesNotMatch(fraudPage, /\bfetch\s*\(/);
});

test('UI-01 SCR-046 live는 사건 ID·공연·요청자·요청 시각·요청 근거와 요약 열람 시각 안내를 보인다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(fraudPage, /mapFraudApprovalHeader\(/);
  assert.match(fraudPage, /header\.caseId/);
  assert.match(fraudPage, /header\.eventId/);
  assert.match(fraudPage, /requesterText\(header\.requesterName, header\.requesterRole\)/);
  assert.match(fraudPage, /kstText\(header\.requestedAt\)/);
  assert.match(fraudPage, /header\.reasonText/);
  assert.match(fraudPage, /요약을 처음 연 시각/);
  assert.match(fraudPage, /kstText\(summaryViewedAt\)/);
  assert.match(fraudPage, /이 열람 시각이 승인 기록에 함께 남습니다/);
});

test('UI-01 SCR-046 live는 사건 요약이 없으면 스켈레톤과 비활성 승인 이유를 보인다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(fraudPage, /approveBlockReason\(/);
  assert.match(fraudPage, /approvalStartIssue\(/);
  assert.match(fraudPage, /requesterId: header\?\.requesterId \?\? ''/);
  assert.match(fraudPage, /meId: me\?\.accountId \?\? ''/);
  assert.match(fraudPage, /aria-busy=\{summary \? undefined : 'true'\}/);
  assert.match(fraudPage, /className="skel"/);
  assert.match(fraudPage, /disabled=\{block !== undefined \|\| busy\}/);
  assert.match(fraudPage, /id="fa-why"/);
});

test('UI-01 SCR-046 live는 409 fraud-summary-not-viewed이면 안내와 요약 다시 불러오기를 보인다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(fraudPage, /const SUMMARY_NOT_VIEWED = 'fraud-summary-not-viewed'/);
  assert.match(fraudPage, /setSummaryReload\(problem\.code === SUMMARY_NOT_VIEWED\)/);
  assert.match(fraudPage, /요약 다시 불러오기/);
  assert.match(fraudPage, /const retrySummary = async \(\) => \{[\s\S]*?await load\(\)/);
  assert.match(fraudPage, /onClick=\{\(\) => void retrySummary\(\)\}/);
});

test('UI-01 SCR-046 live는 손입력 토큰 대신 ReauthDialog(act APPROVAL)를 쓰고 busy로 중복 호출을 막는다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(fraudPage, /<ReauthDialog/);
  assert.match(fraudPage, /act="APPROVAL"/);
  assert.match(fraudPage, /onClose=\{\(\) => setReauthOpen\(false\)\}/);
  assert.match(fraudPage, /onDone=\{\(token\) => void approve\(token\)\}/);
  assert.match(fraudPage, /setReauthOpen\(true\)/);
  assert.match(fraudPage, /onClick=\{tryApprove\}/);
  assert.match(fraudPage, /'x-reauth-token': reauthToken/);
  assert.doesNotMatch(fraudPage, /재인증 토큰/);
  // 승인·반려 두 길 모두 시작 전에 막고 끝나면 푼다
  assert.ok(count(fraudPage, /if \(busy\) return/g) >= 2);
  assert.ok(count(fraudPage, /setBusy\(true\)/g) >= 2);
  assert.ok(count(fraudPage, /finally \{\s*setBusy\(false\)/g) >= 2);
  assert.match(fraudPage, /disabled=\{block !== undefined \|\| busy\}/);
  assert.match(fraudPage, /disabled=\{busy\}/);
});

test('UI-01 SCR-046 live는 사유 범주·공유 속성·근거 신호·취소 마감을 라벨/KST로 보이고 철회 단추를 만들지 않는다', () => {
  const fraudPage = read('./FraudApprovalPage.tsx');
  for (const name of ['reasonCategoryLabel', 'sharedAttributeLabels', 'signalLabels', 'kstText']) {
    assert.match(fraudPage, new RegExp(`${name}\\(`));
  }
  assert.match(fraudPage, /kstText\(summary\.cancelDeadlineAt\)/);
  assert.doesNotMatch(fraudPage, /createOpsApprovalRequestWithdrawal/);
  assert.doesNotMatch(fraudPage, /요청 철회/);
});

test('[ASVS v5.0.0-8.2.2] F-06-3 S3 정산 조정 카드는 ApprovalCard가 그 카드로 보내고 ApprovalSummary·사유 라벨·여섯 금액을 쓴다', () => {
  assert.match(cards, /case 'SETTLEMENT_ADJUSTMENT':\s*\n\s*return <SettlementAdjustmentCard view=\{view\}/);
  const card = sliceFunction(cards, 'SettlementAdjustmentCard');
  assert.ok(card.length > 0, 'SettlementAdjustmentCard 함수가 없다');
  assert.match(card, /ApprovalSummary/);
  assert.match(card, /adjustmentReasonLabel\(/);
  for (const label of ['판매 대금', '환급', '중개수수료', '수수료 부가세', '상계', '지급액']) assert.ok(card.includes(label), label);
  for (const key of ['pg', 'pgStore', 'payoutBankCode', 'payoutAccountLast4', 'payoutBatchId', 'excludedPayments']) {
    assert.doesNotMatch(card, new RegExp(`\\b${key}\\b`), key);
  }
});

test('F04C ⑥ 부정 예매 목록은 승인 대기·실행 실패를 함께 읽고 실패 줄에 안내와 상세 링크를 단다', () => {
  // IR-05: 목록 질의는 모델의 두 상태를 그대로 쓰고, 실행 실패 줄은 안내 글과 /cs/approvals/{approvalId} 링크를 단다.
  const fraudPage = read('./FraudApprovalPage.tsx');
  assert.match(fraudPage, /FRAUD_APPROVAL_LIST_STATUSES/);
  assert.match(fraudPage, /approvalsQuery\(\{[^}]*status:\s*(?:\.\.\.)?FRAUD_APPROVAL_LIST_STATUSES/s);
  assert.match(fraudPage, /useQuery\(\{ \.\.\.FRAUD_APPROVALS/);
  // 승인 대기만 하드코딩하던 질의가 다시 생기지 않는다(FAILED 줄이 목록에서 사라진다)
  assert.doesNotMatch(fraudPage, /status:\s*\[\s*['"]PENDING_APPROVAL['"]\s*\]/);
  assert.match(fraudPage, /fraudApprovalListNote\(/);
  const listStart = fraudPage.indexOf('{items.map(');
  assert.ok(listStart >= 0, '목록 map이 없다');
  const listEnd = fraudPage.indexOf('</ul>', listStart);
  assert.ok(listEnd > listStart, '목록 ul 끝이 없다');
  const list = fraudPage.slice(listStart, listEnd);
  assert.match(list, /fraudApprovalListNote\(/);
  assert.match(list, /approvalStatusLabel\(/);
  assert.match(list, /\/cs\/approvals\/\$\{/);
});
