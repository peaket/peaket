// F-06-3 S3 SCR-046 정산서 수기 조정 양식·카드 배선 시험(F-06-3 GAT-290, settlement §4.3·§9, d5 §7.7,
// docs/review/plans/F-06-3-s3.md §5·§6 '콘솔 배선').
// 이 저장소의 콘솔 시험은 서버 렌더 하네스 없이 모델 단위 + 소스 배선으로 한다. 실제 렌더·눈으로 보는 확인은 T4 브라우저다.
// 생성 호출만 쓰는지, 본문에 disputeId가 없는지, 승인 재인증·철회 숨김·민감 칸 0건을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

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
  assert.match(connected, /useQuery\(\{ \.\.\.settlementBriefQuery\(/);
  assert.match(read('../model/settlement-brief-query.ts'), /getOpsSettlementApprovalBrief\(statementId/);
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
// MQ-10·MQ-11: ⑪~⑬은 글자·괄호 세기 대신 ConnectedPage.tsx 구문 트리(AST)를 본다. 주석·문자열·JSX 화면 글은
// 트리에서 저절로 빠지므로 주석 속 식(MQ-09)·화면 글의 괄호·따옴표(MQ-11)에 흔들리지 않는다.
// console-host의 tsc는 TypeScript 7이라 JS 구문 분석 API(createSourceFile)가 없다. 그래서 선언한 개발 의존
// @peaket/config가 고정한 typescript 6을 그 패키지 자리에서 불러온다(없으면 건너뛰지 않고 여기서 실패한다).
const ts = createRequire(import.meta.resolve('@peaket/config/tsconfig/base.json'))('typescript');
assert.equal(typeof ts.createSourceFile, 'function', '구문 분석용 typescript(createSourceFile)를 불러오지 못했다');
const K = ts.SyntaxKind;
const tree = ts.createSourceFile('ConnectedPage.tsx', connected, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** root 아래에서 pred를 만족하는 마디를 모두 모은다 */
const nodesOf = (root, pred) => {
  const out = [];
  const visit = (n) => {
    if (pred(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
};
/** 괄호·`!` 단언(non-null)을 벗긴다 */
const unwrap = (n) => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n))) n = n.expression;
  return n;
};
const isName = (n, name) => {
  const u = unwrap(n);
  return !!u && ts.isIdentifier(u) && u.text === name;
};
const isNull = (n) => unwrap(n)?.kind === K.NullKeyword;
const isStr = (n, value) => {
  const u = unwrap(n);
  return !!u && ts.isStringLiteral(u) && u.text === value;
};
/** `x.prop`(또는 `x?.prop`)이면 x를, 아니면 null */
const propOf = (n, prop) => {
  const u = unwrap(n);
  return u && ts.isPropertyAccessExpression(u) && u.name.text === prop ? u.expression : null;
};
const EQ = new Set([K.EqualsEqualsEqualsToken, K.EqualsEqualsToken]);
const NE = new Set([K.ExclamationEqualsEqualsToken, K.ExclamationEqualsToken]);
const isBinary = (n, ops) => {
  const u = unwrap(n);
  return !!u && ts.isBinaryExpression(u) && ops.has(u.operatorToken.kind);
};
const either = (n, a, b) => {
  const u = unwrap(n);
  return (a(u.left) && b(u.right)) || (a(u.right) && b(u.left));
};
/** 같은 파일의 이름 하나짜리 `const 이름 = 값` 정의(모듈·함수 안 모두) */
const defs = new Map(
  nodesOf(tree, (n) => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined).map((d) => [d.name.text, d.initializer]),
);
/** 함수로 정의된 이름(`const f = async () => …`, `const f = useCallback(async () => …, [])`)과 그 함수 마디 */
const functions = new Map(
  [...defs].flatMap(([name, init]) => {
    const u = unwrap(init);
    if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return [[name, u]];
    const arg = ts.isCallExpression(u) ? unwrap(u.arguments[0]) : undefined;
    return arg && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) ? [[name, arg]] : [];
  }),
);
const callsTo = (root, names) => nodesOf(root, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text));
const enclosingFunction = (n) => {
  let p = n.parent;
  while (p && !ts.isFunctionLike(p)) p = p.parent;
  return p;
};

// ── ⑪ 양식 조건 ──
const LIST_NAMES = new Set(['view', 'approvalId']);
/** `X.role` 또는 `(X.role ?? '')` */
const isRoleRead = (n) => {
  const u = unwrap(n);
  return !!propOf(ts.isBinaryExpression(u) && u.operatorToken.kind === K.QuestionQuestionToken ? u.left : u, 'role');
};
/** 역할이 cs_lead와 같다는 비교 하나 */
const isLeadCheck = (n) => isBinary(n, EQ) && either(n, isRoleRead, (x) => isStr(x, 'cs_lead'));
/** 목록 화면(상세 없음)을 뜻하는 항: `!view`, `view === null`, `!approvalId`, `approvalId === ''` */
const isListCheck = (n) => {
  const u = unwrap(n);
  if (ts.isPrefixUnaryExpression(u) && u.operator === K.ExclamationToken) return [...LIST_NAMES].some((v) => isName(u.operand, v));
  return isBinary(u, EQ) && (either(u, (x) => isName(x, 'view'), isNull) || either(u, (x) => isName(x, 'approvalId'), (x) => isStr(x, '')));
};
/** 상세 화면을 뜻하는 조건: `view`, `approvalId`, `view !== null`. 이 조건의 거짓 갈래가 목록 화면이다 */
const isDetailCheck = (n) =>
  [...LIST_NAMES].some((v) => isName(n, v)) || (isBinary(n, NE) && either(n, (x) => isName(x, 'view'), isNull));
/** 변수·도우미를 한 단계 정의로 바꿔 넣는다: `isLead` → 그 값, `isCsLead(actor)` → 화살표 함수의 식 몸 */
const expandOnce = (n) => {
  const u = unwrap(n);
  if (ts.isIdentifier(u) && !LIST_NAMES.has(u.text) && defs.has(u.text)) return defs.get(u.text);
  if (ts.isCallExpression(u) && ts.isIdentifier(u.expression) && functions.has(u.expression.text)) {
    const f = functions.get(u.expression.text);
    if (!ts.isBlock(f.body)) return f.body;
  }
  return null;
};
/** 조건을 `&&` 항으로 펼친다. 바꿔 넣은 정의 안의 `&&`도 펼친다(한 단계) */
const termsOf = (cond, expanded = false) => {
  const u = unwrap(cond);
  if (isBinary(u, new Set([K.AmpersandAmpersandToken]))) return [...termsOf(u.left, expanded), ...termsOf(u.right, expanded)];
  const def = expanded ? null : expandOnce(u);
  return def ? termsOf(def, true) : [u];
};
/**
 * 항의 종류. 'lead'(역할 === 'cs_lead'), 'list'(목록 화면), 'neutral'(값 있음 확인: `actor`, `actor?.x`, `x !== null`),
 * 그 밖은 모두 'bad'다: `||`, `!x`, `=== false`, `.includes(`, 다른 역할 글자, 역할 부정 비교 등 넓히거나 뒤집는 꼴.
 */
const kindOf = (t) => {
  if (isLeadCheck(t)) return 'lead';
  if (isListCheck(t)) return 'list';
  const u = unwrap(t);
  if (ts.isIdentifier(u) && !LIST_NAMES.has(u.text)) return 'neutral';
  if (ts.isPropertyAccessExpression(u) && u.name.text !== 'role') return 'neutral';
  const roleFree = nodesOf(u, (x) => ts.isPropertyAccessExpression(x) && x.name.text === 'role').length === 0;
  if (roleFree && isBinary(u, NE) && either(u, () => true, (x) => isNull(x) || isName(x, 'undefined'))) return 'neutral';
  return 'bad';
};
/** JSX 요소에서 위로 올라가며 그 요소를 그리게 하는 조건(`&&` 오른쪽·삼항 갈래·if 갈래)을 모은다. 함수 경계에서 멈춘다 */
const gatesOf = (element) => {
  const gates = [];
  let child = element;
  for (let n = element.parent; n && !ts.isFunctionLike(n) && !ts.isSourceFile(n); child = n, n = n.parent) {
    if (ts.isConditionalExpression(n) || ts.isIfStatement(n)) {
      const cond = ts.isIfStatement(n) ? n.expression : n.condition;
      const whenTrue = ts.isIfStatement(n) ? n.thenStatement : n.whenTrue;
      const whenFalse = ts.isIfStatement(n) ? n.elseStatement : n.whenFalse;
      if (child === whenTrue) gates.push({ cond, when: true });
      else if (child === whenFalse) gates.push({ cond, when: false });
      else gates.push({ bad: n });
    } else if (ts.isBinaryExpression(n)) {
      if (n.operatorToken.kind === K.AmpersandAmpersandToken && child === n.right) gates.push({ cond: n.left, when: true });
      else gates.push({ bad: n });
    }
  }
  return gates;
};

// ── ⑫ 브리프 결속(MQ-12: 비교의 극성까지 본다) ──
const sideIsBriefId = (x) => isName(propOf(x, 'statementId'), 'brief');
const sideIsTarget = (x) => isName(propOf(x, 'targetRef'), 'view');
/** `brief.statementId === view.targetRef`(같음) / `!==`(다름) */
const isBindEq = (n) => isBinary(n, EQ) && either(n, sideIsBriefId, sideIsTarget);
const isBindNe = (n) => isBinary(n, NE) && either(n, sideIsBriefId, sideIsTarget);
/** 이항 연산자 하나로 이어진 항을 펼친다(괄호는 벗긴다) */
const flatten = (n, op) => {
  const u = unwrap(n);
  return ts.isBinaryExpression(u) && u.operatorToken.kind === op ? [...flatten(u.left, op), ...flatten(u.right, op)] : [u];
};
const andTerms = (n) => flatten(n, K.AmpersandAmpersandToken);
const orTerms = (n) => flatten(n, K.BarBarToken);
/** 변수 정의의 값 식: `const x = 식`, `const x = useMemo(() => 식, […])`(식 몸 또는 return 하나). 처리기 정의는 값이 아니다 */
const valueOf = (init) => {
  const u = unwrap(init);
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return null;
  if (ts.isCallExpression(u) && ts.isIdentifier(u.expression)) {
    if (u.expression.text !== 'useMemo') return null;
    const f = unwrap(u.arguments[0]);
    if (!f || !(ts.isArrowFunction(f) || ts.isFunctionExpression(f))) return null;
    if (!ts.isBlock(f.body)) return f.body;
    const ret = f.body.statements.length === 1 && ts.isReturnStatement(f.body.statements[0]) ? f.body.statements[0].expression : undefined;
    return ret ?? null;
  }
  return u;
};
/**
 * '같은 정산서'를 뜻하는 결속 변수: 값 식을 `&&` 항으로 펼쳤을 때 `===` 결속 비교나 다른 결속 변수가 항으로 있다.
 * (`brief.statementId !== view.targetRef`를 담거나 `||`로 엮은 변수는 '같음'이 아니므로 세지 않는다)
 */
const bindVars = (() => {
  const vars = new Set();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, init] of defs) {
      const value = vars.has(name) ? null : valueOf(init);
      if (value && andTerms(value).some((t) => isBindEq(t) || (ts.isIdentifier(t) && vars.has(t.text)))) {
        vars.add(name);
        changed = true;
      }
    }
  }
  return vars;
})();
/** 같은 정산서일 때 참인 항: `===` 결속, 결속 변수 */
const isMatch = (t) => isBindEq(t) || (ts.isIdentifier(unwrap(t)) && bindVars.has(unwrap(t).text));
/** 다른 정산서일 때 참인 항: `!==` 결속, `!결속변수`, `!(… && 같음 …)` */
const isMismatch = (t) => {
  const u = unwrap(t);
  if (isBindNe(u)) return true;
  return ts.isPrefixUnaryExpression(u) && u.operator === K.ExclamationToken && andTerms(u.operand).some(isMatch);
};
/** 문(statement)이 곧바로 돌아가는가: `return …` 또는 `return`이 든 블록 */
const returns = (s) => !!s && (ts.isReturnStatement(s) || (ts.isBlock(s) && s.statements.some((x) => ts.isReturnStatement(x))));

// ── ⑬ 브리프 읽기 처리기 ──
/** 브리프 질의(settlementBriefQuery → getOpsSettlementApprovalBrief)를 직접 또는 다른 처리기를 거쳐 다시 읽는 함수 이름 */
const briefReaders = (() => {
  const readers = new Set([...functions].filter(([, f]) => /\bbriefRead\.refetch\(/.test(f.getText(tree))).map(([n]) => n));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, f] of functions) {
      if (!readers.has(name) && callsTo(f, readers).length > 0) {
        readers.add(name);
        changed = true;
      }
    }
  }
  return readers;
})();
const createCall = (name) => callsTo(tree, new Set([name]))[0];

test('F-06-3 S3 ⑪ 목록 화면은 cs_lead에게만 정산 조정 요청 양식을 그린다(MQ-04)', () => {
  // 계획 §5.2: ConnectedPage가 목록 화면(approvalId 없음)에서 로그인 역할이 cs_lead일 때만 그린다(commander·operator·cs_agent에게는 그리지 않는다).
  // 정본 settlement §9 cs_lead 줄: 이의 없는 수기 조정은 승인 업무(SCR-046)에서 정산서 ID로 요청한다.
  const imported = nodesOf(
    tree,
    (n) =>
      ts.isImportDeclaration(n) &&
      ts.isStringLiteral(n.moduleSpecifier) &&
      n.moduleSpecifier.text === './SettlementAdjustmentForm' &&
      !!n.importClause?.namedBindings &&
      ts.isNamedImports(n.importClause.namedBindings) &&
      n.importClause.namedBindings.elements.some((e) => e.name.text === 'SettlementAdjustmentForm'),
  );
  assert.equal(imported.length, 1, "SettlementAdjustmentForm을 './SettlementAdjustmentForm'에서 가져오지 않는다");
  const tags = nodesOf(tree, (n) => (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(tree) === 'SettlementAdjustmentForm');
  assert.equal(tags.length, 1, '요청 양식은 한 곳에만 그린다');
  const element = ts.isJsxOpeningElement(tags[0]) ? tags[0].parent : tags[0];
  let lead = false;
  let list = false;
  for (const gate of gatesOf(element)) {
    // MQ-10: `||`·`??`·조건의 왼쪽 자리에 두면 조건과 상관없이 그려진다
    assert.ok(!gate.bad, `양식이 조건으로 좁혀지지 않는 자리에 있다: ${gate.bad?.getText(tree)}`);
    const text = gate.cond.getText(tree);
    if (!gate.when) {
      // 거짓 갈래는 상세 조건(`view ? 상세 : 목록`)의 목록 갈래일 때만 받는다
      assert.ok(isDetailCheck(gate.cond), `양식이 조건(${text})의 거짓 갈래에 있다`);
      list = true;
      continue;
    }
    assert.ok(!isDetailCheck(gate.cond), `양식을 상세 갈래(${text})에 그린다`);
    for (const term of termsOf(gate.cond)) {
      const kind = kindOf(term);
      assert.notEqual(kind, 'bad', `양식 조건 ${text}의 항 ${term.getText(tree)}이 cs_lead만으로 좁히지 않는다(||·!·=== false·.includes·다른 역할)`);
      if (kind === 'lead') lead = true;
      if (kind === 'list') list = true;
    }
  }
  assert.ok(lead, "양식 조건에 역할 === 'cs_lead' 항이 없다");
  assert.ok(list, '양식이 목록 화면(view 삼항의 목록 갈래 또는 !view 조건)에 있지 않아 상세 화면에도 보인다');
});

test('F-06-3 S3 ⑫ 정산 조정 승인은 브리프의 정산서 ID가 승인 업무 targetRef와 같을 때만 열린다(MQ-05, IR-02)', () => {
  // 계획 §5.3·IR-02: 다른 정산서의 금액을 보며 승인하지 않는다. 승인 처리기와 승인 단추 모두 맞대고, 극성(같을 때 보내고 다를 때 막음)까지 본다(MQ-12).
  const call = createCall('createOpsApprovalRequestApproval');
  assert.ok(call, '승인 생성 호출이 없다');
  const handler = enclosingFunction(call);
  assert.ok(handler, '승인 호출을 담은 처리기가 없다');
  // (가) 생성 호출 앞의 `if (… || 다름 || …) return`이 다른 정산서를 막는다
  const guards = nodesOf(
    handler,
    (n) => ts.isIfStatement(n) && n.end <= call.getStart(tree) && returns(n.thenStatement) && orTerms(n.expression).some(isMismatch),
  );
  // (나) 생성 호출이 `if (… && 같음 && …)`의 참 갈래 안에 있다
  let inMatchBranch = false;
  for (let child = call, n = call.parent; n && n !== handler; child = n, n = n.parent) {
    if (ts.isIfStatement(n) && n.thenStatement === child && andTerms(n.expression).some(isMatch)) inMatchBranch = true;
  }
  assert.ok(
    guards.length > 0 || inMatchBranch,
    '승인 처리기가 보내기 전에 브리프 정산서 ID와 targetRef가 다르면 막지 않는다(`if (… brief.statementId !== view.targetRef …) return` 또는 `if (같음) { 보냄 }`)',
  );
  // 단추: `disabled`(또는 aria-disabled) 식의 `||` 항에 '다름'(`!결속변수`·`!==` 결속)이 있다
  const locks = nodesOf(
    tree,
    (n) =>
      ts.isJsxAttribute(n) &&
      ['disabled', 'aria-disabled'].includes(n.name.getText(tree)) &&
      !!n.initializer &&
      ts.isJsxExpression(n.initializer) &&
      !!n.initializer.expression &&
      orTerms(n.initializer.expression).some(isMismatch),
  );
  assert.ok(locks.length > 0, '승인 단추를 브리프 정산서 ID·targetRef가 다를 때 잠그지 않는다(`disabled={… || !일치}`)');
});

test('F-06-3 S3 ⑬ 정산 조정 승인·반려가 끝나면 브리프를 다시 읽는다(MQ-06)', () => {
  // 계획 §1 '승인 상세'·§2-3: 승인·반려 뒤 상태·금액을 다시 읽는다. 생성 호출을 담은 try 몸(catch·finally 앞)에서
  // 그 호출 뒤에 브리프를 읽는 처리기를 부른다.
  assert.ok(briefReaders.size > 0, '정산 조정 브리프를 읽는 처리기가 없다');
  for (const name of ['createOpsApprovalRequestApproval', 'createOpsApprovalRequestRejection']) {
    const call = createCall(name);
    assert.ok(call, `${name} 호출이 없다`);
    let child = call;
    let tryNode = call.parent;
    while (tryNode && !(ts.isTryStatement(tryNode) && tryNode.tryBlock === child) && !ts.isFunctionLike(tryNode)) {
      child = tryNode;
      tryNode = tryNode.parent;
    }
    assert.ok(tryNode && ts.isTryStatement(tryNode), `${name} 호출이 try 몸 안에 없다`);
    const after = callsTo(tryNode.tryBlock, briefReaders).filter((n) => n.getStart(tree) > call.end);
    assert.ok(after.length > 0, `${name} 성공 뒤 브리프를 다시 읽지 않는다(읽는 처리기: ${[...briefReaders].join(', ')})`);
  }
});

test('GAT-290 ① 휴대폰에서는 조정 요청 양식 대신 안내 카드를 그 자리에 둔다(d5 §3.9, BC-14)', () => {
  assert.match(form, /useLayout\(\) === 'phone' \? <BigScreenNote what="정산서 수기 조정 요청은 태블릿이나 데스크톱에서 합니다" \/> : <AdjustmentForm \/>/);
  assert.equal(form.split('<AdjustmentForm />').length, 2, '양식을 그리는 곳은 한 곳뿐이다');
});

test('GAT-290 ② 요청자에게는 승인할 수 없는 까닭을 먼저 보인다(d5 §7.7 ③, BC-09)', async () => {
  const { adjustmentApproveWhy } = await import('../model/live.ts');
  const view = { requestedBy: { adminAccountId: 'a-1', displayName: null, role: 'cs_lead' } };
  const self = { accountId: 'a-1', role: 'cs_lead' };
  for (const brief of [true, false]) assert.equal(adjustmentApproveWhy(view, self, brief), '요청한 분은 승인할 수 없습니다');
  const other = { accountId: 'a-2', role: 'commander' };
  assert.match(adjustmentApproveWhy(view, other, true), /^승인하면 재인증 창이 열립니다/);
  assert.match(adjustmentApproveWhy(view, other, false), /금액 항목을 불러오지 못해/);
  assert.match(adjustmentApproveWhy(view, null, true), /^승인하면 재인증 창이 열립니다/);
  assert.match(connected, /id="sa-approve-why"[\s\S]{0,80}adjustmentApproveWhy\(view, actor, briefMatchesTarget\)/);
});

test('GAT-290 ③ 양식 머리에 이의가 있는 조정을 어디서 하는지 적는다(d5 §7.7, BC-01)', () => {
  assert.match(form, /파트너 이의가 없는 정산서를 고칠 때 씁니다\. 이의를 받아들인 조정은 CS 처리함의/);
});
