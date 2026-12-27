// SCR-065 파트너사·계약 화면의 배선 시험(BAT-615 LCH-070, J-T29 ⑧).
// 실제 경로가 계약·판매자·결제사 자리와 viewer 차단, CS 읽기 전용을 지키는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 화면이 읽는 질의(서버 값 캐시, docs/frontend.md §3.1.1) */
const queries = read('../model/promoter-queries.ts') + read('../../../shared/api/promoters-query.ts') + read('../../../shared/api/ops-read.ts');

test('SCR065_계약_탭은_목록·상세·계약_이력_변경_요청을_실제_API로_부른다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  for (const name of ['ensureConsoleApi', 'opsApiAvailable', 'listOpsPromoters', 'getOpsPromoter', 'listOpsPromoterContractTerms', 'createOpsPromoterContractTermChange', 'createOpsPromoter']) {
    assert.match(src + queries, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  for (const query of ['promotersQuery', 'promoterDetailQuery', 'contractTermsQuery']) {
    assert.match(src, new RegExp(`useQuery\\(\\{ \\.\\.\\.${query}\\(`), `${query}로 읽지 않는다`);
  }
  assert.match(src, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.match(src, /type PromoterTab = 'contract' \| 'seller' \| 'pg'/);
  for (const label of ['계약', '판매자 정보', '결제사 등록', '변경 이력', '계약 조건 변경 요청']) {
    assert.ok(src.includes(label), `${label} 화면 요소가 없다`);
  }
  assert.match(src, /pendingContractApprovalId/);
  assert.match(src, /contractChangePending/);
  assert.match(src, /승인 대기/);
  assert.match(src, /validUntil/);
  assert.match(src, /formatBp\(/);
});

test('SCR065_판매자_정보_탭은_있는_칸만_보여_주고_없는_칸은_받지_않음으로_둔다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  assert.match(src, /tab === 'seller'/);
  assert.match(src, /detail\.seller/);
  for (const field of ['legalName', 'representative', 'businessRegNo', 'mailOrderReportNo', 'address', 'phone', 'email']) {
    assert.ok(src.includes(field), `판매자 정보 ${field} 칸이 없다`);
  }
  assert.match(src, /받지 않음/);
  assert.match(src, /detail\.verifiedAt/);
});

test('F-07-9_T1-08_판매자_정보_변경_검토는_목록·현재값_대비·승인_반려_사유를_실제_API로_보낸다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  for (const label of ['판매자 정보 변경 검토', '검토 중인 변경 요청', '지금 값', '바꿀 값', '승인', '반려', '사유', '판매자 정보를 불러오는 중…', '검토할 판매자 정보 변경 요청이 없습니다.']) {
    assert.ok(src.includes(label), `${label} 화면 요소가 없다`);
  }
  assert.match(src, /pendingSellerChange/);
  assert.match(src, /seller=\{detail\.seller\} request=\{detail\.pendingSellerChange\}[\s\S]*sellerChangeRows\(seller, request\.changes\)/);
  assert.match(src, /createOpsPromoterSellerProfileChangeDecision/);
  assert.match(src, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.match(src, /decisionLabel\(decision\)/);
  assert.match(src, /validateSellerDecision\(/);
  assert.match(src, /sellerReviewProblemMessage\(e\)/);
  assert.match(src, /maxLength=\{500\}/);
  // 계좌 전체 번호는 이 화면이 읽지도 쓰지도 않는다(ASVS 14.2.6).
  assert.doesNotMatch(src, /accountNumber|account_number/);
});

// 반려일 때만 그리는지, 고른 값이 본문에 실리는지는 화면을 실제로 누르는 tools/web-checks/reflow/console-seller-review.spec.mjs가 본다
test('J-T45 ⑧ 사유 범주는 정해 둔 목록에서 고르고 내부 사유 위에 있으며, 글은 파트너에게 보이지 않는다고 적는다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  // 칸 이름은 d5 §7.13
  const categoryAt = src.indexOf('사유 범주(파트너에게 보입니다)');
  const reasonAt = src.indexOf('내부 사유(파트너에게 보이지 않습니다)');
  assert.ok(categoryAt > 0, '사유 범주 칸 이름이 없다');
  assert.ok(reasonAt > categoryAt, '사유 범주가 내부 사유 위에 있지 않다');
  assert.match(src.slice(categoryAt, reasonAt), /SELLER_REJECTION_OPTIONS\.map\(/);
});

test('F-07-9_T1-08_검토_버튼은_operator·commander만_활성이고_CS·viewer는_비활성_이유가_보인다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  assert.match(src, /canDecideSellerChange\(role\)/);
  assert.match(src, /const isLocked = !canDecide \|\| review\.draft\.busy/);
  assert.equal((src.match(/ disabled=\{isLocked\}\s+aria-disabled=\{isLocked\}\s+onClick=\{\(\) => review\.begin\('(APPLIED|REJECTED)'\)\}/g) ?? []).length, 2);
  assert.match(src, /판매자 정보 검토는 operator·commander만 할 수 있습니다\. CS는 읽기만 합니다\./);
  // 360(휴대폰)에서 두 열이 12열로 펴진다(콘솔 반응형).
  assert.match(src, /const listSpan = layout === 'phone' \? 'span-12' : 'span-5'/);
  assert.match(src, /const detailSpan = layout === 'phone' \? 'span-12' : 'span-7'/);
});

test('SCR065_결제사_등록_탭은_모르는_상태를_등록_전이라고_적지_않는다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  assert.match(src, /tab === 'pg'/);
  // 이 경로의 등록 값은 서버가 늘 빈 값으로 준다. 판매 승인 화면에서 '등록됨'인 파트너를 여기서 '등록 전'이라고 적지 않는다
  assert.match(src, /등록 상태를 이 화면에 아직 연결하지 않았습니다/);
  assert.match(queries, /payoutAccount: null/);
  assert.match(queries, /pgRegistration: \{ tossSellers: unknown\[\]; portonePartnerRegistered: boolean \}/);
  assert.equal((src.match(/<dd>확인 안 됨<\/dd>/g) ?? []).length, 3);
  assert.doesNotMatch(src, /<dd>(등록 전|연동 전)<\/dd>/);
});

test('SCR065_viewer는_화면에_들어올_수_없고_CS는_읽기_전용이다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  assert.match(src, /const ACCESS: Record<ConsoleRole, boolean> = \{ viewer: false, operator: true, commander: true, cs_agent: true, cs_lead: true \}/);
  assert.match(src, /if \(!ACCESS\[role\]\) return <NoAccess/);
  assert.match(src, /const canWrite = role === 'operator' \|\| role === 'commander'/);
  assert.match(src, /\{canWrite \?/);
  assert.match(src, /<PromoterCreatePanel isOpen=\{isCreateOpen && canWrite\}/);
  assert.match(src, /\{change\.isOpen && canWrite && !isPending \?/);
  assert.match(src, /const isPending = Boolean\(detail\.pendingContractApprovalId\)[\s\S]*disabled=\{isPending\}/);
});

test('SCR065_오류_문구는_409·422·503을_구분하고_서버_원문을_그대로_보이지_않는다', () => {
  const model = read('../model/contracts.ts');
  assert.match(model, /status === 409 && type === 'contract-change-pending'/);
  assert.match(model, /status === 409/);
  assert.match(model, /status === 422/);
  assert.match(model, /status === 503/);
  assert.match(model, /status === 403/);
  assert.match(model, /export function formatBp/);
  assert.match(model, /export function parseBp/);
  assert.match(model, /bp \/ 100/);
  assert.match(model, /Math\.round\(n \* 100\)/);
  // 875bp → 8.75%, 8.75% → 875bp를 표기 함수가 다룬다(값은 화면 표기다)
  assert.match(model, /10,000bp = 100%|10_000bp = 100%|875bp → 8\.75%/);
});

test('SCR065_RV-03_계약_변경_요청은_멱등_키를_보낸다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  assert.match(src, /sendOnce\(\['contract-term-change', promoterId, checked\.body\], \(key\) =>/, '파트너와 바꿀 내용으로 멱등 키를 정하지 않는다');
  const at = src.indexOf('createOpsPromoterContractTermChange(');
  assert.ok(at >= 0, 'createOpsPromoterContractTermChange 호출이 없다');
  const call = src.slice(at, at + 900);
  assert.match(call, /headers\s*:/, '생성 호출에 머리(options)를 넘기지 않는다');
  assert.match(call, /['"]idempotency-key['"]\s*:\s*key\b/i, '생성 호출이 Idempotency-Key를 싣지 않는다');
});

test('F-07-9 T2-12_파트너를_바꾸면_이전_상세·검토를_버리고_늦게_온_응답으로_덮지_않는다', () => {
  const src = pageSource(new URL('../', import.meta.url));
  // 상세와 계약 이력은 파트너 ID를 키로 하는 질의라 앞 파트너의 값이나 늦게 온 답이 새 파트너의 자리에 오지 않는다(동작은 connected-notice.test.mjs).
  assert.match(src, /useQuery\(\{ \.\.\.promoterDetailQuery\(promoterId\)/);
  assert.match(src, /const detail = detailRead\.data;/);
  assert.match(queries, /params: \{ promoterId \}/);
  assert.doesNotMatch(src + queries, /placeholderData|keepPreviousData/, '앞 파트너의 값을 새 파트너의 자리에 남긴다');
  // 파트너마다 작업대를 새로 열어 검토와 계약 변경의 초안을 버린다(동작은 partner-switch.test.mjs).
  assert.match(src, /<PromoterWorkspace\s+key=\{selectedId\}\s+promoterId=\{selectedId\}/);
  // 승인·반려는 지금 상세의 요청 ID를 그 파트너에 묶고, 결정 호출은 묶인 대상일 때만 보낸다.
  assert.match(src, /requestId: detail\?\.pendingSellerChange\?\.requestId \?\? null/);
  assert.match(src, /if \(requestId\) setDraft\(beginSellerReview\(promoterId, requestId, next\)\)/);
  assert.match(src, /if \(!reviewTargets\(draft, promoterId, requestId\)\) \{\s+setDraft\(EMPTY_SELLER_REVIEW\);\s+return;/);
  assert.match(src, /openDecision: reviewTargets\(draft, promoterId, requestId\) \? decision : null/);
  // 늦게 온 상세·결정 응답이 다른 파트너 화면에 알리지 않는다.
  assert.match(src, /isSelected: \(promoterId: string\) => selectedRef\.current === promoterId/);
  assert.ok((src.match(/if \(!isSelected\(promoterId\)\) return;/g) ?? []).length >= 3, '늦은 응답을 거르지 않는다');
});

test('SCR065_실제_경로는_연결_화면을_쓰고_디자인_보드는_미리보기에만_남긴다', () => {
  const src = read('./Page.tsx');
  assert.match(src, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(src, /const ACCESS: Record<ConsoleRole, Access> = \{ viewer: 'none', operator: 'act', commander: 'act', cs_agent: 'read', cs_lead: 'read' \}/);
  assert.match(src, /ACCESS\[chosen\] === 'none'/);
  assert.match(src, /<ReadOnlyScope on=\{!!chosen && ACCESS\[chosen\] === 'read'\}/);
});
