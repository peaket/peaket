// R-T55 ③~⑤ 운영 콘솔 결제 도구 패널·승인 카드·배선과 생성 클라이언트 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 6, payment §4.1, transfer-refund §7.2).
// 이 저장소의 콘솔 시험은 서버 렌더 하네스 없이 모델 단위 + 소스 배선으로 한다(settlement-adjustment-wiring.test.mjs와 같은 꼴).
// 생성 클라이언트만 쓰는지, 브라우저 저장소·HTML 주입·새 fetch가 없는지, 원문을 글자 노드(<pre>)로만 그리는지, 역할·재인증·반려 사유·철회 숨김을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { approvalSource, partSource } from './approval-source.mjs';

const read = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const readDirModels = (rel, suffix = '.ts') => {
  // 폴더 URL 끝에 /를 붙여야 new URL(name, dir)이 마지막 조각(model)을 파일 이름으로 보고 상위 폴더를 열지 않는다
  const dir = new URL(`${rel.replace(/\/+$/, '')}/`, import.meta.url);
  return readdirSync(dir)
    .filter((name) => name.endsWith(suffix))
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .join('\n');
};

const panel = partSource('paymentTools');
const card = read('./PaymentOpsCard.tsx');
const connected = approvalSource();
const paymentDecision = read('./PaymentOpsDecision.tsx');
const model = read('../model/payment-tools.ts');
const live = read('../model/live.ts');
const ops = read('../../../../../../packages/api-client/src/gen/endpoints/ops/ops.ts');
const operations = read('../../../../../../packages/api-client/src/gen/operations.ts');
const approvalKindModel = read('../../../../../../packages/api-client/src/gen/model/approvalRequestKind.ts');
const approvalRequestModel = read('../../../../../../packages/api-client/src/gen/model/approvalRequest.ts');
const allApiModels = readDirModels('../../../../../../packages/api-client/src/gen/model', '.ts');
const contractsApprovalRequest = read('../../../../../../packages/contracts/src/gen/openapi/model/approvalRequest.zod.ts');
const contractsOpsModels = readDirModels('../../../../../../packages/contracts/src/gen/openapi/model', '.zod.ts');

test('R-T55 ③ 결제 도구 패널은 생성 클라이언트 세 호출만 쓰고 fetch·HTML 주입·브라우저 저장소를 쓰지 않는다', () => {
  assert.match(panel, /(?:from '@peaket\/api-client\/endpoints\/ops'|import\('@peaket\/api-client\/endpoints\/ops'\))/);
  assert.match(panel, /getOpsPaymentToolPgLookup\(/);
  assert.match(panel, /createOpsPaymentRefundResend\(/);
  assert.match(panel, /createOpsPaymentLedgerCorrection\(/);
  assert.doesNotMatch(panel, /\bfetch\s*\(/);
  assert.doesNotMatch(panel, /XMLHttpRequest|EventSource|WebSocket/);
  assert.doesNotMatch(panel, /dangerouslySetInnerHTML|\binnerHTML\b/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(model, /\bfetch\s*\(/);
  assert.doesNotMatch(model, /dangerouslySetInnerHTML|localStorage|sessionStorage|indexedDB/);
});

test('R-T55 ③ 패널에는 조회 입력·요청 여섯 칸+사유·멱등 키·이동·접수 불확실 안내와 원문 <pre> 글자 렌더가 있다', () => {
  assert.ok(panel.length > 0, 'PaymentToolsPanel.tsx가 없다');
  for (const text of ['주문 ID', '결제 ID', '대상', '취소 ID', '시도', '금액', '사유', '환불 재전송 요청', '원장 정리 요청', '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.', '원문이 커서 요약만 표시합니다']) {
    assert.ok(panel.includes(text), text);
  }
  for (const key of ['domain', 'targetId', 'orderId', 'cancellationId', 'attempt', 'amount', 'reason']) {
    assert.ok(panel.includes(key), `요청·조회 칸 ${key}`);
  }
  assert.match(panel, /submissionKeyOf\(/);
  assert.match(panel, /['"]Idempotency-Key['"]/i);
  assert.match(panel, /navigate\(\s*(?:`\/cs\/approvals\/\$\{[^}]+\}`|'\/cs\/approvals\/' \+)/);
  // 원문은 <pre>의 글자 자식으로만 그린다
  const preAt = panel.indexOf('<pre');
  assert.ok(preAt >= 0, '<pre> 요소가 없다');
  const preEnd = panel.indexOf('</pre>', preAt);
  assert.ok(preEnd > preAt, '<pre> 닫힘이 없다');
  const pre = panel.slice(preAt, preEnd);
  assert.match(pre, /JSON\.stringify\(/);
  assert.doesNotMatch(pre, /dangerouslySetInnerHTML|\binnerHTML\b/);
});

// ── ConnectedPage.tsx AST: 목록에서 역할 operator·commander에만 패널 ──
const ts = createRequire(import.meta.resolve('@peaket/config/tsconfig/base.json'))('typescript');
assert.equal(typeof ts.createSourceFile, 'function', '구문 분석용 typescript(createSourceFile)를 불러오지 못했다');
const K = ts.SyntaxKind;
const tree = ts.createSourceFile('ConnectedPage.tsx', read('./ConnectedPage.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const nodesOf = (root, pred) => {
  const out = [];
  const visit = (n) => {
    if (pred(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
};
const unwrap = (n) => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n))) n = n.expression;
  return n;
};
const isDetailCheck = (n) => {
  const u = unwrap(n);
  if (!u) return false;
  if (ts.isIdentifier(u) && (u.text === 'view' || u.text === 'approvalId')) return true;
  if (ts.isBinaryExpression(u) && u.operatorToken.kind === K.ExclamationEqualsEqualsToken) {
    const l = unwrap(u.left);
    const r = unwrap(u.right);
    if (ts.isIdentifier(l) && l.text === 'view' && r?.kind === K.NullKeyword) return true;
  }
  return false;
};
const isListCheck = (n) => {
  const u = unwrap(n);
  if (!u) return false;
  if (ts.isPrefixUnaryExpression(u) && u.operator === K.ExclamationToken) {
    const o = unwrap(u.operand);
    return ts.isIdentifier(o) && (o.text === 'view' || o.text === 'approvalId');
  }
  if (ts.isBinaryExpression(u) && (u.operatorToken.kind === K.EqualsEqualsEqualsToken || u.operatorToken.kind === K.EqualsEqualsToken)) {
    const l = unwrap(u.left);
    const r = unwrap(u.right);
    if (ts.isIdentifier(l) && (l.text === 'view' || l.text === 'approvalId') && r?.kind === K.NullKeyword) return true;
    if (ts.isIdentifier(l) && l.text === 'approvalId' && ts.isStringLiteral(r) && r.text === '') return true;
  }
  return false;
};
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

test('R-T55 ③ 목록 화면은 operator·commander에게만 PaymentToolsPanel을 그리고 cs_*·viewer에는 그리지 않는다', () => {
  const imported = nodesOf(
    tree,
    (n) =>
      ts.isImportDeclaration(n) &&
      ts.isStringLiteral(n.moduleSpecifier) &&
      n.moduleSpecifier.text === './PaymentToolsPanel' &&
      !!n.importClause?.namedBindings &&
      ts.isNamedImports(n.importClause.namedBindings) &&
      n.importClause.namedBindings.elements.some((e) => e.name.text === 'PaymentToolsPanel'),
  );
  assert.equal(imported.length, 1, "PaymentToolsPanel을 './PaymentToolsPanel'에서 가져오지 않는다");
  const tags = nodesOf(tree, (n) => (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(tree) === 'PaymentToolsPanel');
  assert.equal(tags.length, 1, 'PaymentToolsPanel은 한 곳에만 그린다');
  const element = ts.isJsxOpeningElement(tags[0]) ? tags[0].parent : tags[0];
  let roleGate = false;
  let listGate = false;
  for (const gate of gatesOf(element)) {
    assert.ok(!gate.bad, `패널이 조건으로 좁혀지지 않는 자리에 있다: ${gate.bad?.getText(tree)}`);
    const text = gate.cond.getText(tree);
    if (!gate.when) {
      assert.ok(isDetailCheck(gate.cond), `패널이 조건(${text})의 거짓 갈래에 있다`);
      listGate = true;
      continue;
    }
    if (isListCheck(gate.cond)) listGate = true;
    if (/role/.test(text) && text.includes('operator') && text.includes('commander') && !/cs_agent|cs_lead|viewer/.test(text)) roleGate = true;
  }
  assert.ok(roleGate, "패널 조건에 operator·commander 역할 제한이 없다");
  assert.ok(listGate, '패널이 목록 화면에만 있지 않다');
});

test('R-T55 ④ PaymentOpsCard는 정해진 표시만 그리고 원문·카드·계좌·전화·메일 칸과 철회·HTML 주입이 없다', () => {
  assert.ok(card.length > 0, 'PaymentOpsCard.tsx가 없다');
  for (const text of ['kindLabel(', 'statusOf(', 'targetId', 'amount', 'reasonText', 'precheck', 'result', 'resultCode', 'executedAt']) {
    assert.ok(card.includes(text), text);
  }
  assert.ok(/사전 확인/.test(card), '사전 확인 요약 문구');
  // 구문 트리로 주석·식별자 이름·className은 건너뛰고 렌더되는 글자·데이터 접근·금지 API만 본다
  const cardTree = ts.createSourceFile('PaymentOpsCard.tsx', card, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const forbiddenFields = new Set(['raw', 'card', 'accountNumber', 'accountNo', 'phone', 'email']);
  const forbiddenApis = new Set(['dangerouslySetInnerHTML', 'innerHTML', 'createOpsApprovalRequestWithdrawal']);
  const pieces = [];
  const propertyHits = [];
  const apiHits = [];
  const collectExprStrings = (n) => {
    if (!n) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      pieces.push(n.text);
      return;
    }
    if (ts.isTemplateExpression(n)) {
      pieces.push(n.head.text);
      for (const s of n.templateSpans) {
        pieces.push(s.literal.text);
        collectExprStrings(s.expression);
      }
      return;
    }
    ts.forEachChild(n, collectExprStrings);
  };
  const visitCard = (n, collectText = true) => {
    if (ts.isJsxText(n)) {
      const text = n.text.trim();
      if (collectText && text) pieces.push(text);
    } else if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(cardTree);
      if (forbiddenApis.has(name)) apiHits.push(name);
      // 표시 속성(className·style 등)의 문자열은 화면 글이 아니므로 값 안의 문자열을 훑지 않는다
      const presentation = /^(?:className|class|style|key|id|role|type|data-[a-z0-9-]+)$/i.test(name);
      if (!presentation && n.initializer && collectText) {
        if (ts.isStringLiteral(n.initializer)) pieces.push(n.initializer.text);
        else if (ts.isJsxExpression(n.initializer) && n.initializer.expression) collectExprStrings(n.initializer.expression);
      }
      ts.forEachChild(n, (c) => visitCard(c, presentation ? false : collectText));
      return;
    } else if (ts.isJsxExpression(n) && n.expression) {
      if (collectText) collectExprStrings(n.expression);
    } else if (ts.isPropertyAccessExpression(n)) {
      if (forbiddenFields.has(n.name.text)) propertyHits.push(n.name.text);
      if (forbiddenApis.has(n.name.text)) apiHits.push(n.name.text);
    } else if (ts.isElementAccessExpression(n) && n.argumentExpression && ts.isStringLiteral(n.argumentExpression)) {
      if (forbiddenFields.has(n.argumentExpression.text)) propertyHits.push(n.argumentExpression.text);
      if (forbiddenApis.has(n.argumentExpression.text)) apiHits.push(n.argumentExpression.text);
    } else if (ts.isBindingElement(n)) {
      const key = n.propertyName && ts.isIdentifier(n.propertyName) ? n.propertyName.text : ts.isIdentifier(n.name) ? n.name.text : '';
      if (forbiddenFields.has(key)) propertyHits.push(key);
    } else if (ts.isIdentifier(n) && forbiddenApis.has(n.text)) {
      apiHits.push(n.text);
    }
    ts.forEachChild(n, (c) => visitCard(c, collectText));
  };
  visitCard(cardTree);
  const rendered = pieces.join('\n');
  assert.doesNotMatch(rendered, /\b(?:raw|card|accountNumber|accountNo|phone|email)\b/i);
  assert.doesNotMatch(rendered, /카드|계좌번호|전화번호|이메일/);
  assert.doesNotMatch(rendered, /철회|withdraw/i);
  assert.deepEqual(propertyHits, [], `결제 도구 승인 카드가 금지 칸을 읽는다: ${propertyHits.join(', ')}`);
  assert.deepEqual(apiHits, [], `결제 도구 승인 카드가 금지 API를 쓴다: ${apiHits.join(', ')}`);
});

test('R-T55 ④ ConnectedPage는 새 두 종류를 정산 조정과 가르고 재인증·반려 사유 필수·paymentOpsActionsOf·철회 숨김을 배선한다', () => {
  for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) assert.ok(connected.includes(kind), kind);
  assert.match(connected, /PaymentOpsCard/);
  assert.match(connected, /paymentOpsActionsOf\(/);
  assert.match(connected, /act="APPROVAL"/);
  assert.match(connected, /<ReauthDialog /);
  assert.match(connected, /X-Reauth-Token/);
  // 반려는 사유 필수(공백만 넣은 사유도 거절)
  assert.match(connected, /reason\.trim\(\)/);
  // FAILED·EXECUTING 재승인과 DONE 거절 안내
  assert.ok(connected.includes('FAILED') && connected.includes('EXECUTING'), 'FAILED·EXECUTING 재승인 안내');
  assert.match(connected, /approval-not-pending|DONE|이미 처리/);
  // 두 종류는 결제 도구 판단 판으로만 가고, 그 판에는 철회가 없다
  assert.match(connected, /case 'PAYMENT_REFUND_RESEND':\s*case 'PAYMENT_LEDGER_CORRECTION':\s*return <PaymentOpsDecision /);
  assert.ok(paymentDecision.length > 0, 'PaymentOpsDecision.tsx가 없다');
  assert.doesNotMatch(paymentDecision, /withdraw|철회/i);
  assert.match(paymentDecision, /if \(!actions\.approve\) return;/);
  assert.match(paymentDecision, /if \(busy \|\| !actions\.reject\) return;/);
  // 기존 정산 조정 양식 분기는 남아 있다
  assert.match(connected, /SettlementAdjustmentForm/);
  assert.match(connected, /SETTLEMENT_ADJUSTMENT/);
});

test('R-T55 ⑤ 생성 ops 클라이언트·operations 메타데이터에 새 작업 셋이 있다', () => {
  for (const name of ['getOpsPaymentToolPgLookup', 'createOpsPaymentRefundResend', 'createOpsPaymentLedgerCorrection']) {
    assert.match(ops, new RegExp(`export const ${name}\\s*=\\s*async`));
  }
  const entryOf = (id) => {
    const at = operations.indexOf(`${id}:`);
    assert.ok(at >= 0, `${id} 항목이 없다`);
    return operations.slice(at, operations.indexOf('\n', at));
  };
  const lookup = entryOf('getOpsPaymentToolPgLookup');
  assert.match(lookup, /method: "GET"/);
  assert.match(lookup, /path: "\/v1\/ops\/payment-tools\/pg-lookups"/);
  assert.match(lookup, /host: "ops-api"/);
  assert.match(lookup, /kind: "read"/);
  assert.match(lookup, /cookie: true/);
  assert.match(lookup, /cache: "no-store"/);
  assert.match(lookup, /orderId/);
  assert.match(lookup, /paymentId/);

  const resend = entryOf('createOpsPaymentRefundResend');
  assert.match(resend, /method: "POST"/);
  assert.match(resend, /path: "\/v1\/ops\/payment-tools\/refund-resends"/);
  assert.match(resend, /host: "ops-api"/);
  assert.match(resend, /cookie: true/);
  const correction = entryOf('createOpsPaymentLedgerCorrection');
  assert.match(correction, /method: "POST"/);
  assert.match(correction, /path: "\/v1\/ops\/payment-tools\/ledger-corrections"/);
  assert.match(correction, /host: "ops-api"/);
  assert.match(correction, /cookie: true/);
});

test('R-T55 ⑤ ApprovalRequest 생성 모델·계약에 새 두 종류와 paymentOps·조회·요청·결과 모델이 있다', () => {
  for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) {
    assert.ok(approvalKindModel.includes(kind), `approvalRequestKind.ts: ${kind}`);
    assert.ok(approvalRequestModel.includes(kind) || approvalKindModel.includes(kind), kind);
  }
  assert.ok(approvalRequestModel.includes('paymentOps'), 'ApprovalRequest.paymentOps');
  assert.ok(contractsApprovalRequest.includes('paymentOps'), '계약 ApprovalRequest paymentOps');
  for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) assert.ok(contractsApprovalRequest.includes(kind), `계약 kind ${kind}`);
  assert.ok(allApiModels.length > 0, 'API 생성 모델 파일을 하나도 읽지 못했다(경로 오류)');
  assert.ok(contractsOpsModels.length > 0, '계약 생성 모델 파일을 하나도 읽지 못했다(경로 오류)');
  const allModels = `${allApiModels}\n${contractsOpsModels}`;
  for (const name of ['PaymentPgLookup', 'PaymentRefundResendRequest', 'PaymentLedgerCorrectionRequest', 'PaymentOpsDetails', 'PaymentOpsPrecheck', 'PaymentOpsResult']) {
    assert.ok(allModels.includes(name), `생성 모델 ${name}`);
  }
  // 기존 일반 승인 입력 enum에는 새 종류가 없다(일반 경로 422의 근거)
  const inputKindModel = read('../../../../../../packages/api-client/src/gen/model/approvalRequestInputKind.ts');
  if (inputKindModel.length > 0) {
    for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) assert.equal(inputKindModel.includes(kind), false, `일반 입력 enum에 ${kind}가 있다`);
  }
});

// ── IR-02 구현 리뷰: 조회·제출 비동기 경합 ──
const panelTree = ts.createSourceFile('PaymentToolsPanel.tsx', panel, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panelFunctionText = (name) => {
  const decls = nodesOf(panelTree, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === name) return true;
    return (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === name &&
      !!n.initializer &&
      (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
    );
  });
  return decls.length === 1 ? decls[0].getText(panelTree) : '';
};
const jsxOnChangeTexts = (needle) =>
  nodesOf(panelTree, (n) => ts.isJsxAttribute(n) && n.name.getText(panelTree) === 'onChange' && !!n.initializer && n.initializer.getText(panelTree).includes(needle)).map((n) => n.getText(panelTree));
const stateSetterOf = (stateName) => {
  const m = panel.match(new RegExp(`\\[\\s*${stateName}\\s*,\\s*([A-Za-z_$][\\w$]*)\\s*\\]\\s*=\\s*useState`));
  return m?.[1] ?? '';
};

test('R-T55 ③ IR-02 조회 입력이 바뀌면 진행 중 조회의 잠금을 풀고 세대를 무효화해 늦은 응답을 버린다', () => {
  assert.ok(panel.length > 0, 'PaymentToolsPanel.tsx가 없다');
  const clearLookup = panelFunctionText('clearLookupResult');
  assert.ok(clearLookup.length > 0, 'clearLookupResult 함수가 있다');
  const busySetter = stateSetterOf('lookupBusy');
  assert.ok(busySetter.length > 0, 'lookupBusy 상태 setter를 찾지 못했다');
  const resetPaths = [clearLookup, ...jsxOnChangeTexts('clearLookupResult')].join('\n');
  assert.match(resetPaths, new RegExp(`${busySetter}\\s*\\(\\s*false\\s*\\)`), '조회 입력을 바꾸면 lookupBusy를 풀어야 한다(진행 중 조회 finally는 세대가 달라 실행되지 않는다)');
  assert.match(clearLookup, /(?:\.current\s*(?:\+=|\+\+|=)|(?:\+\+|--)\s*[A-Za-z_$][\w$]*\.current|abort\s*\()/, '조회 입력 변경은 진행 중 조회 세대를 무효화해야 한다');
  const lookupPayment = panelFunctionText('lookupPayment');
  assert.ok(lookupPayment.length > 0, 'lookupPayment 함수가 있다');
  assert.match(lookupPayment, /lookupRequest\.current/, '조회 응답 적용 전에 요청 세대를 확인해야 한다');
  assert.match(lookupPayment, new RegExp(`finally\\s*\\{[\\s\\S]*lookupRequest\\.current[\\s\\S]*${busySetter}\\s*\\(\\s*false\\s*\\)`), '조회 finally는 같은 세대일 때만 잠금을 풀어야 한다');
});

test('R-T55 ③ IR-02 제출 중 초안이 바뀌면 늦은 응답의 createdId·안내를 반영하지 않는다', () => {
  assert.ok(panel.length > 0, 'PaymentToolsPanel.tsx가 없다');
  const changeDraft = panelFunctionText('changeDraft');
  assert.ok(changeDraft.length > 0, 'changeDraft 함수가 있다');
  const draftPaths = [changeDraft, ...jsxOnChangeTexts('changeDraft')].join('\n');
  assert.match(draftPaths, /(?:\.current\s*(?:\+=|\+\+|=)|(?:\+\+|--)\s*[A-Za-z_$][\w$]*\.current)/, '초안이 바뀌면 제출 세대를 올려야 한다');
  const submit = panelFunctionText('submit');
  assert.ok(submit.length > 0, 'submit 함수가 있다');
  const apiAt = submit.indexOf('createOpsPaymentRefundResend');
  assert.ok(apiAt >= 0, 'submit이 생성 클라이언트를 부른다');
  const after = submit.slice(apiAt);
  const mutation = /\b(?:setUncertain|setNotice|setCreatedId)\s*\(/.exec(after);
  assert.ok(mutation, 'submit이 응답 결과를 상태에 반영한다');
  const head = after.slice(0, mutation.index);
  const comparesGeneration = /(?:===|!==|==|!=)[^;)]*\.current|\.current[^;)]*(?:===|!==|==|!=)/.test(head);
  assert.ok(comparesGeneration, '제출 응답을 상태에 반영하기 전에 보낸 초안 세대와 현재 세대를 견줘야 한다');
});
