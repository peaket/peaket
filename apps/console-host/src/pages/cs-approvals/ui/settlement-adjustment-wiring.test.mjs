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

// ── 합치기 게이트 지적 MQ-04~06(2026-12-07): F-06-4 예매 제한 흐름과 같은 화면에 다시 넣을 때 빠지기 쉬운 연결 ──
// 감독이 충돌을 풀며 ConnectedPage의 s3 연결을 뺐을 때 ①~⑩은 이 셋이 빠진 것을 잡지 못했다.
// 함수·변수 이름에 기대지 않는다: 처리기는 `const 이름 = async`·`useCallback(async`로 자르고, 브리프를 읽는 처리기는
// 생성 호출 getOpsSettlementApprovalBrief를 부르는 것과 그것을 다시 부르는 것으로 찾는다.
// MQ-09: ⑪~⑬은 주석을 지운 사본(code)을 읽는다. 지운 식·호출이 주석으로만 남아 통과하지 않게 한다(①~⑩은 동결이라 그대로).

/** 주석을 지운다: JSX `{/* … *\/}`, `/* … *\/`, 줄 전체 `//`와 공백 뒤 `//`(문자열 안 `https://` 같은 것은 남긴다). */
const stripComments = (src) =>
  src
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n');
const code = stripComments(connected);

/** `src[open]`의 여는 괄호 `(`와 짝인 닫는 괄호 위치. 따옴표·백틱 문자열 안 괄호는 세지 않는다. 짝이 없으면 -1 */
const closeOf = (src, open) => {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = src.indexOf(ch, i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
};
/** 화면의 `{view ? ( 상세 ) : ( 목록 )}` 삼항에서 두 갈래의 [여는 괄호, 닫는 괄호] 위치. 괄호 짝으로 자르므로 안쪽 삼항에 흔들리지 않는다 */
const viewBranchesOf = (src) => {
  const m = /\{\s*view\s*(?:!==?\s*null\s*)?\?\s*\(/.exec(src);
  if (!m) return null;
  const detailOpen = m.index + m[0].length - 1;
  const detailClose = closeOf(src, detailOpen);
  if (detailClose < 0) return null;
  const alt = /^\)\s*:\s*\(/.exec(src.slice(detailClose));
  if (!alt) return null;
  const listOpen = detailClose + alt[0].length - 1;
  const listClose = closeOf(src, listOpen);
  return listClose < 0 ? null : { detail: [detailOpen, detailClose], list: [listOpen, listClose] };
};
const within = ([from, to], at) => at > from && at < to;
/** 식 안 변수를 그 정의(`const 이름 = …;`)로 바꿔 넣는다(한 단계) */
const expandVars = (src, expr) =>
  expr.replace(/\b[A-Za-z_]\w*\b/g, (id) => {
    const def = new RegExp(`const ${id}\\s*=\\s*([^;]+);`).exec(src);
    return def ? `(${def[1]})` : id;
  });
/** 역할이 cs_lead와 같다는 긍정 비교 / cs_lead가 아니라는 부정 비교 */
const ROLE_IS_LEAD = /\brole\s*===\s*'cs_lead'|'cs_lead'\s*===\s*[\w?.]*\brole\b/;
const ROLE_NOT_LEAD = /\brole\s*!==?\s*'cs_lead'|'cs_lead'\s*!==?|!\s*\(\s*[\w?.]*\brole\s*===\s*'cs_lead'/;
/** 목록 화면(approvalId 없음)을 뜻하는 조건 */
const LIST_ONLY = /!\s*view\b|\bview\s*===?\s*null\b|!\s*approvalId\b|\bapprovalId\s*===\s*''/;

/** ConnectedPage 몸 안 처리기(`  const 이름 = async` 또는 `useCallback(async`)의 이름과 몸. 몸은 다음 `  const`까지다. */
const handlersOf = (src) =>
  [...src.matchAll(/\n {2}const (\w+) = (?:useCallback\()?async\b/g)].map((m) => {
    const end = src.indexOf('\n  const ', m.index + 1);
    return { name: m[1], at: m.index, body: src.slice(m.index, end < 0 ? src.length : end) };
  });
/** 정산 조정 브리프를 (직접 또는 다른 처리기를 거쳐) 읽는 처리기 이름 */
const briefReadersOf = (src) => {
  const handlers = handlersOf(src);
  const readers = new Set(handlers.filter((h) => h.body.includes('getOpsSettlementApprovalBrief(')).map((h) => h.name));
  for (let changed = true; changed; ) {
    changed = false;
    for (const h of handlers) {
      if (readers.has(h.name)) continue;
      if ([...readers].some((r) => new RegExp(`\\b${r}\\(`).test(h.body))) {
        readers.add(h.name);
        changed = true;
      }
    }
  }
  return readers;
};
/** 브리프의 정산서 ID와 승인 업무의 대상(targetRef)을 맞대는 식 */
const BIND = /brief\??\.statementId\s*[!=]==?\s*view\??\.targetRef|view\??\.targetRef\s*[!=]==?\s*brief\??\.statementId/;

test('F-06-3 S3 ⑪ 목록 화면은 cs_lead에게만 정산 조정 요청 양식을 그린다(MQ-04)', () => {
  // 계획 §5.2: ConnectedPage가 목록 화면(approvalId 없음)에서 로그인 역할이 cs_lead일 때만 그린다.
  // 정본 settlement §9 cs_lead 줄: 이의 없는 수기 조정은 승인 업무(SCR-046)에서 정산서 ID로 요청한다.
  assert.match(code, /import \{[^}]*\bSettlementAdjustmentForm\b[^}]*\} from '\.\/SettlementAdjustmentForm'/);
  const tags = [...code.matchAll(/<SettlementAdjustmentForm\b/g)];
  assert.equal(tags.length, 1, '요청 양식은 한 곳에만 그린다');
  const at = tags[0].index;
  // MQ-08 ②③: 상세·목록 삼항을 괄호 짝으로 잘라 양식이 어느 갈래에 있는지 본다
  const branches = viewBranchesOf(code);
  assert.ok(branches, '상세·목록을 가르는 `{view ? ( … ) : ( … )}` 삼항이 없다');
  assert.ok(within(branches.list, code.indexOf('items.map(')), '목록(items.map)이 목록 갈래에 없다');
  assert.ok(!within(branches.detail, at), '요청 양식을 상세 갈래에 그린다');
  // 양식 바로 앞 조건(`{조건 ? <양식` 또는 `{조건 && <양식`). 변수는 그 정의로 바꿔 본다
  const gate = code.slice(Math.max(0, at - 300), at).match(/\{\s*([^{}]+?)\s*(?:\?|&&)\s*\(?\s*$/);
  assert.ok(gate, '요청 양식을 역할 조건 없이 그린다');
  const cond = expandVars(code, gate[1]);
  // MQ-08 ①: 긍정 비교(=== 'cs_lead')가 있고 부정 비교·부정한 긍정 비교가 없다
  assert.match(cond, ROLE_IS_LEAD, `요청 양식 조건(${gate[1]})이 역할 === 'cs_lead'를 보지 않는다`);
  assert.doesNotMatch(cond, ROLE_NOT_LEAD, `요청 양식 조건(${gate[1]})이 cs_lead가 아닌 사람에게 양식을 연다`);
  // 삼항 밖이면 조건이 목록 화면(!view·approvalId 없음)일 때로 좁혀야 한다. 아니면 상세 화면에도 보인다
  if (!within(branches.list, at)) assert.match(`${gate[1]} ${cond}`, LIST_ONLY, '요청 양식이 목록 갈래 밖에 있고 목록 화면 조건도 없어 상세 화면에도 보인다');
});

test('F-06-3 S3 ⑫ 정산 조정 승인은 브리프의 정산서 ID가 승인 업무 targetRef와 같을 때만 열린다(MQ-05, IR-02)', () => {
  // 계획 §5.3·IR-02: 다른 정산서의 금액을 보며 승인하지 않는다. 승인 처리기와 승인 단추(또는 그 단추에 넘기는 값) 모두 맞댄다.
  const bindVars = [...code.matchAll(new RegExp(`const (\\w+) =[^;]*?(?:${BIND.source})`, 'g'))].map((m) => m[1]);
  const binds = (text) => BIND.test(text) || bindVars.some((v) => new RegExp(`\\b${v}\\b`).test(text));
  const callAt = code.indexOf('createOpsApprovalRequestApproval(');
  assert.ok(callAt > 0, '승인 생성 호출이 없다');
  const approveHandler = handlersOf(code).filter((h) => h.at < callAt).at(-1);
  assert.ok(approveHandler, '승인 호출을 담은 처리기가 없다');
  assert.ok(binds(code.slice(approveHandler.at, callAt)), '승인 처리기가 보내기 전에 브리프 정산서 ID와 targetRef를 맞대지 않는다');
  const attrs = [...code.matchAll(/\b\w+=\{([^{}]*)\}/g)].map((m) => m[1]);
  assert.ok(attrs.some(binds), '승인 단추를 브리프 정산서 ID·targetRef 일치로 잠그지 않는다');
});

test('F-06-3 S3 ⑬ 정산 조정 승인·반려가 끝나면 브리프를 다시 읽는다(MQ-06)', () => {
  // 계획 §1 '승인 상세'·§2-3: 승인·반려 뒤 상태·금액을 다시 읽는다. 성공 갈래(catch 앞)에서 브리프를 읽는 처리기를 부른다.
  const readers = briefReadersOf(code);
  assert.ok(readers.size > 0, '정산 조정 브리프를 읽는 처리기가 없다');
  for (const call of ['createOpsApprovalRequestApproval(', 'createOpsApprovalRequestRejection(']) {
    const at = code.indexOf(call);
    assert.ok(at > 0, `${call} 호출이 없다`);
    const success = code.slice(at, code.indexOf('} catch', at));
    assert.ok(
      [...readers].some((r) => new RegExp(`\\b${r}\\(`).test(success)),
      `${call} 성공 뒤 브리프를 다시 읽지 않는다(읽는 처리기: ${[...readers].join(', ')})`,
    );
  }
});
