// J-T32 SCR-049 정산 지급 연결 화면(BAT-630 LCH-110, d5 §7.10, settlement §9, ASVS 8.2.1·8.2.2).
// 실제 API 함수·역할·재인증·승인 기한·보류 사유·계좌 끝 4자리·KYC 예고를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const readOptional = (rel) => {
  try {
    return read(rel);
  } catch {
    return '';
  }
};
const page = read('./ConnectedPage.tsx');
const model = read('../model/settlement-payout.ts');
const routePage = read('./Page.tsx');

/** 문자열·주석 안의 괄호를 건너뛰고 여는 괄호의 짝을 찾는다 */
function skipString(source, at, quote) {
  for (let i = at + 1; i < source.length; i += 1) {
    if (source[i] === '\\') {
      i += 1;
      continue;
    }
    if (source[i] === quote) return i;
  }
  return source.length - 1;
}

function matching(source, openAt) {
  const closeOf = { '(': ')', '{': '}', '[': ']' }[source[openAt]];
  assert.ok(closeOf, `여는 괄호가 아니다: ${openAt}`);
  let depth = 0;
  for (let i = openAt; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === source[openAt]) depth += 1;
    else if (ch === closeOf) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  assert.fail(`${source[openAt]}의 짝을 찾지 못했다`);
}

/** 문자열·주석을 건너뛰며 여는 괄호의 짝을 한 번에 모은다 */
function bracketPairs(source) {
  const stack = [];
  const pairs = new Map();
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') stack.push(i);
    else if (ch === ')' || ch === ']' || ch === '}') {
      const open = stack.pop();
      if (open === undefined) continue;
      pairs.set(open, i);
      pairs.set(i, open);
    }
  }
  return pairs;
}

/** `{` 바로 앞 머리말이 함수(화살표·선언·메서드)면 이름과 시작 위치를 준다. if/for 같은 제어 블록은 null */
function functionHead(source, open, pairs) {
  const ws = (k) => /\s/.test(source[k] ?? '');
  let i = open - 1;
  while (ws(i)) i -= 1;

  if (source[i] === '>' && source[i - 1] === '=') {
    let k = i - 2;
    while (ws(k)) k -= 1;
    // `=>` 앞에서 가장 가까운 매개변수 닫는 괄호를 찾는다. 반환 타입(`: Promise<void>`)이 끼어도 된다.
    let paramEnd = -1;
    for (let j = k; j >= 0 && j > k - 160; j -= 1) {
      if (source[j] === ';' || source[j] === '{' || source[j] === '}') break;
      if (source[j] === ')' && pairs.get(j) !== undefined) {
        paramEnd = j;
        break;
      }
    }
    if (paramEnd >= 0) {
      k = pairs.get(paramEnd) - 1;
      while (ws(k)) k -= 1;
    } else {
      // 괄호 없는 매개변수 하나(`token =>`)는 식별자를 거슬러 올라간다.
      while (k >= 0 && /[\w$]/.test(source[k])) k -= 1;
      while (ws(k)) k -= 1;
    }
    if (source.slice(k - 4, k + 1) === 'async') {
      k -= 5;
      while (ws(k)) k -= 1;
    }
    const start = k + 1;
    // `const 이름 = ...`뿐 아니라 `const 이름 = useCallback(\n ...` 같은 감싼 화살표에서도 이름을 얻는다.
    const before = source.slice(Math.max(0, start - 240), start);
    const assignments = [...before.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^;]*?)?=\s*(?:await\s+)?[^;{}]*$/g)];
    return { name: assignments.at(-1)?.[1] ?? null, start };
  }

  if (source[i] === ')') {
    const paren = pairs.get(i);
    if (paren === undefined) return null;
    let k = paren - 1;
    while (ws(k)) k -= 1;
    const nameMatch = /([A-Za-z_$][\w$]*)$/.exec(source.slice(Math.max(0, k - 80), k + 1));
    if (!nameMatch) return null;
    const name = nameMatch[1];
    if (['if', 'for', 'while', 'switch', 'catch', 'with', 'function'].includes(name)) return null;
    let start = k - name.length + 1;
    const beforeName = source.slice(Math.max(0, start - 20), start);
    if (/function\s+$/.test(beforeName)) start -= beforeName.length - beforeName.lastIndexOf('function');
    return { name, start };
  }

  return null;
}

/** `marker`를 품은 가장 안쪽 함수(선언·변수 화살표·인라인 화살표) 본문을 잘라 낸다 */
function functionBlock(source, marker) {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `미수금 실행에 ${marker}가 없다`);
  const pairs = bracketPairs(source);
  for (let open = at - 1; open >= 0; open -= 1) {
    if (source[open] !== '{' || (pairs.get(open) ?? -1) < at) continue;
    const head = functionHead(source, open, pairs);
    if (!head) continue;
    return { name: head.name, text: source.slice(head.start, pairs.get(open) + 1) };
  }
  assert.fail(`${marker}를 품은 함수를 찾지 못했다`);
}

/** 주석·문자열 밖의 `{ ... }` 짝을 모두 모은다 */
function objectBlocks(source) {
  const pairs = bracketPairs(source);
  return [...pairs].filter(([open, close]) => open < close && source[open] === '{').map(([open, close]) => source.slice(open, close + 1));
}

/** 확인 대화상자 상태 객체에서 멱등 키를 만드는 모양(리터럴·변수·줄임 속성)을 본다(RV-08) */
function dialogKeyFactory(state, page) {
  const literal = /(?:^|[,{]\s*)key\s*:\s*([^,}\n]+)/.exec(state);
  if (literal) {
    const value = literal[1].trim();
    if (/\bnewKey\s*\(/.test(value)) return true;
    const varName = /^([A-Za-z_$][\w$]*)$/.exec(value)?.[1];
    return varName ? new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*newKey\\(`).test(page) : false;
  }
  return /(?:^|[,{]\s*)key\s*(?=[,}])/.test(state) && /(?:const|let|var)\s+key\s*=\s*newKey\(/.test(page);
}

/** `<Tag`에서 시작해 여는 태그 하나만 잘라 낸다(속성 중괄호·문자열 안의 `>`는 건너뛴다) */
function jsxTag(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    else if (ch === '>' && depth === 0) return source.slice(start, i + 1);
  }
  return null;
}

/** 여는 태그의 `onDone={...}` 식만 꺼낸다(함수 이름이 description·onClose 문자열에 있어도 통과하지 않는다) */
function onDoneExpression(tag) {
  for (let i = 0; i < tag.length; i += 1) {
    const ch = tag[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(tag, i, ch);
      continue;
    }
    if (tag.startsWith('onDone', i) && !/[\w$]/.test(tag[i - 1] ?? '')) {
      const eq = /^\s*=\s*\{/.exec(tag.slice(i + 6));
      if (!eq) continue;
      const open = i + 6 + eq[0].length - 1;
      return tag.slice(open + 1, matching(tag, open));
    }
  }
  return null;
}

/** onDone 식이 실행 함수(또는 그 함수를 부르는 래퍼·별칭)를 가리키는지 본다(RV-07) */
function onDoneReferences(tag, exec, page) {
  const expr = onDoneExpression(tag);
  if (expr === null) return false;
  const squash = (text) => text.replace(/\s+/g, ' ').trim();
  if (exec.name && new RegExp(`\\b${exec.name}\\b`).test(expr)) return true;
  if (squash(expr).includes(squash(exec.text))) return true;
  const alias = /^([A-Za-z_$][\w$]*)$/.exec(expr.trim())?.[1];
  return Boolean(alias && exec.name && new RegExp(`(?:const|let|var)\\s+${alias}\\s*=\\s*[^;\n]*\\b${exec.name}\\b`).test(page));
}

/** `name(` 호출 하나의 인자까지 잘라 낸다 */
function callBlock(source, name) {
  const at = source.indexOf(`${name}(`);
  assert.ok(at >= 0, `${name} 호출이 없다`);
  return source.slice(at, matching(source, at + name.length) + 1);
}

/** 같은 이름의 호출 블록 모두(첫 쪽과 [더 보기]처럼 여러 번 부르는 함수를 차례로 본다) */
function callBlocks(source, name) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(`${name}(`, from);
    if (at < 0) return out;
    out.push(source.slice(at, matching(source, at + name.length) + 1));
    from = at + name.length;
  }
}

/** 조건에 `pattern`이 걸린 if 하나의 본문을 잘라 낸다(중괄호·한 줄 모두) */
function ifBlock(source, pattern) {
  for (const m of source.matchAll(/\bif\s*\(/g)) {
    const open = source.indexOf('(', m.index);
    const close = matching(source, open);
    if (!pattern.test(source.slice(open + 1, close))) continue;
    let i = close + 1;
    while (/\s/.test(source[i] ?? '')) i += 1;
    if (source[i] === '{') return source.slice(i, matching(source, i) + 1);
    const end = source.indexOf(';', i);
    assert.ok(end >= 0, '한 줄 if의 끝을 찾지 못했다');
    return source.slice(i, end + 1);
  }
  return null;
}

test('J-T32 ① 지급일 탭은 실제 묶음 목록·정산서·미수금 API를 부르고 승인 기한을 보인다', () => {
  for (const name of ['listOpsPayoutBatches', 'getOpsPayoutBatch', 'listOpsSettlements', 'listOpsReceivables', 'listOpsApprovalRequests']) {
    assert.match(page, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.match(page, /ensureConsoleApi\(/);
  assert.match(page, /payoutDate/);
  assert.match(page, /approvalDueAt|승인 기한/);
  assert.match(page, /statementCount|건수/);
  assert.match(page, /totalAmount|합계/);
});

test('J-T32 ① viewer는 승인 업무 조회가 403이어도 정산을 보고, 승인 상태는 없음이 아니라 볼 수 없음으로 나온다', () => {
  assert.match(page, /listOpsApprovalRequests\([\s\S]{0,160}?\.catch\([\s\S]{0,120}?status === 403\) return null;\s*throw e;/);
  assert.match(page, /setApprovalsHidden\(approvalResponse === null\)/);
  assert.match(page, /approvalsHidden \? '볼 수 없음'/);
});

test('J-T32 ② 상세는 정산서·지급 건·보류 사유·계좌 끝 4자리·KYC 예고를 보인다', () => {
  assert.match(page, /getOpsPayoutBatch\(/);
  assert.match(page, /statements/);
  assert.match(page, /payouts/);
  assert.match(page, /holds/);
  assert.match(page, /holdReason/);
  assert.match(page, /payoutAccountLast4/);
  assert.match(page, /kycNotice|KYC 예고/);
  assert.match(page, /balanceConfirmed|잔액 확인/);
  assert.match(page, /role="button"[\s\S]{0,200}tabIndex=\{0\}/);
  assert.match(page, /onKeyDown/);
});

test('J-T32 ③ viewer는 읽기, operator는 확인 요청·실행 기록, commander는 재인증 뒤 승인·반려, CS는 차단한다', () => {
  assert.match(page, /canApprove\(/);
  assert.match(page, /canRequest\(/);
  assert.match(page, /canRecordExecution\(/);
  assert.match(page, /ReauthDialog/);
  assert.match(page, /createOpsApprovalRequestApproval/);
  assert.match(page, /createOpsApprovalRequestRejection/);
  assert.match(page, /createOpsPayoutBatch\(/);
  assert.match(page, /createOpsPayoutBatchPortoneExecution\(/);
  assert.match(model, /role === 'operator' \|\| role === 'commander'/);
  assert.match(model, /export function canApprove[\s\S]{0,80}role === 'commander'/);
  assert.match(model, /cs_agent/);
  assert.match(model, /cs_lead/);
  assert.match(page, /403|권한 없음|CS 담당자|NoAccess/);
});

test('J-T32 ④ 디자인 보드는 ?state= 미리보기에만 남기고 실제 경로는 연결 화면을 쓴다', () => {
  assert.match(routePage, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(routePage, /function BoardPage/);
});

test('J-T32 ⑥ 연결 화면은 확인 → 공용 재인증(act APPROVAL) → 해당 ops 경로를 재인증 토큰·멱등 키 머리와 함께 한 번 부르고 성공하면 그 줄을 다시 그린다', () => {
  // 지급 승인 블록이 아니라 미수금 실행 함수 하나를 잘라 그 안에서 함께 본다(RV-04).
  const exec = functionBlock(page, 'createOpsReceivableGuaranteeCollection(');

  const bodyVar = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*receivableBody\(/.exec(exec.text)?.[1];
  for (const name of [
    'createOpsReceivableGuaranteeCollection',
    'createOpsReceivableBilling',
    'createOpsReceivableCollection',
    'createOpsReceivableWriteOff',
  ]) {
    const call = callBlock(exec.text, name);
    assert.ok(
      call.includes('receivableBody(') || (bodyVar && new RegExp(`\\b${bodyVar}\\b`).test(call)),
      `${name}에 receivableBody의 본문을 넘기지 않는다`,
    );
  }

  // 미수금 동작의 재인증은 공용 부품에 act="APPROVAL"과 그 동작 설명을 넘긴다(계획 §0.3·§3.3).
  // onDone이 실행 함수(또는 래퍼·별칭)를 실제로 가리켜야 지급 승인 대화상자를 고쳐 통과할 수 없다(RV-07).
  const reauthTags = [...page.matchAll(/<ReauthDialog\b/g)].map((m) => jsxTag(page, m.index));
  assert.ok(reauthTags.length >= 1, 'ReauthDialog를 쓰지 않는다');
  const reauth = reauthTags.find((tag) => onDoneReferences(tag, exec, page));
  assert.ok(reauth, `미수금 실행 함수 ${exec.name ?? '인라인 화살표'}를 ReauthDialog의 onDone에 넘기지 않는다`);
  assert.match(reauth, /act="APPROVAL"/, '미수금 재인증에 act="APPROVAL"을 넘기지 않는다');
  assert.match(reauth, /description=/, '미수금 재인증에 동작을 설명하는 description을 넘기지 않는다');

  // 머리: 멱등 키와 재인증 토큰(guidelines §4, d5 §7.10). 지급 승인 블록의 문자열로는 통과하지 않는다.
  assert.match(exec.text, /'Idempotency-Key'/, '미수금 호출에 Idempotency-Key 머리가 없다');
  assert.match(exec.text, /'x-reauth-token'/, '미수금 호출에 x-reauth-token 머리가 없다');

  // 성공하면 응답의 receivable로 그 줄만 다시 그린다.
  assert.match(exec.text, /receivableResult\(/, '미수금 응답을 receivableResult로 읽지 않는다');
  assert.match(exec.text, /setReceivables\(/, '미수금 줄을 다시 그리지 않는다');

  // 확인 전 검증은 대화상자를 열기 전에 한다(계획 §3.3).
  assert.match(page, /receivableFormError\(/);

  // 실패하면 같은 키로 다시 시도할지 정한다(계획 §3.2 receivableKeyAfter).
  assert.match(exec.text, /receivableKeyAfter\(/, '미수금 실패에서 멱등 키를 다시 정하지 않는다');

  // 확인 대화상자를 열 때 멱등 키를 한 번 만든다(계획 §3.3 상태 { row, kind, form, key, error, busy }).
  // `key: newKey()` 리터럴·`const key = newKey()` 변수·줄임 속성을 모두 받는다(RV-08).
  const dialogState = objectBlocks(page).find(
    (block) => ['row', 'kind', 'form', 'key'].every((field) => new RegExp(`\\b${field}\\b`).test(block)) && dialogKeyFactory(block, page),
  );
  assert.ok(dialogState, '대화상자 상태에 row·kind·form·key가 있으면서 newKey()로 멱등 키를 만들지 않는다');

  // 실행 중에는 두 번 부르지 않는다. 이 가드도 미수금 실행 함수 안에 있어야 한다.
  assert.match(exec.text, /if \([^\n]*busy[^\n]*\) return;/, '미수금 실행 함수에 busy 가드가 없다');
});

test('J-T32 ⑦ 409를 받으면 목록을 다시 읽고 422·403·503은 확인 대화상자에 남긴다', () => {
  const exec = functionBlock(page, 'createOpsReceivableGuaranteeCollection(');
  assert.match(exec.text, /receivableProblem\(/, '미수금 실행 함수가 receivableProblem으로 오류를 나누지 않는다');

  // reload·close·focus를 읽는 분기와 그 분기가 하는 일을 함께 본다(지급 승인 블록의 await load()로는 통과하지 않는다).
  // 속성 접근(problem.reload)과 구조 분해(if (reload))를 모두 받는다(RV-08).
  const reload = ifBlock(exec.text, /\breload\b/);
  assert.ok(reload, '409의 reload 분기가 없다');
  assert.match(reload, /await load\(\)/, '409에서 목록을 다시 읽지 않는다');

  const close = ifBlock(exec.text, /\bclose\b/);
  assert.ok(close, 'close 분기가 없다');
  assert.match(close, /set[A-Za-z0-9_]*\(null\)/, 'close일 때 확인 대화상자를 닫지 않는다');

  // 초점은 if 분기 안의 focus 호출뿐 아니라 조건부 autoFocus도 인정한다(RV-08). 어느 쪽도 없으면 실패한다.
  const focus = ifBlock(exec.text, /\bfocus\b/);
  const focusAction = /(?:\.focus\(\)|autoFocus|set[A-Za-z0-9_]*[Ff]ocus\(|focus=)/;
  const autoFocusSources = `${page}\n${readOptional('./ReceivableActionDialog.tsx')}`;
  const conditionalAutoFocus =
    /autoFocus=\{[^}]*\bfocus\b[^}]*\}/.test(autoFocusSources) || /autoFocus=\{[^}]*\berror\b[^}]*\bfield\b[^}]*\}/.test(autoFocusSources);
  assert.ok(
    (focus && focusAction.test(focus)) || (conditionalAutoFocus && /\bfocus\b/.test(exec.text)),
    '422에서 칸에 초점을 주지 않는다(focus 분기·조건부 autoFocus가 없다)',
  );
});

test('J-T32 ⑧ 연결 화면은 휴대폰 배치에서 미수금 표에 동작을 넘기지 않는다', () => {
  assert.match(page, /useLayout\(\)/, '연결 화면이 배치를 읽지 않는다');
  assert.match(page, /<ReceivableTable\b/, '미수금 표 부품을 쓰지 않는다');
  assert.match(page, /layout=\{layout\}/, '미수금 표에 배치를 넘기지 않는다');
  assert.doesNotMatch(page, /receivables\.slice\(0,\s*8\)/, '미수금 8줄 자르기가 남아 있다');
  // F07C ⑧에서 커서를 더한 새 모양을 본다. 첫 쪽은 여전히 limit 100이다.
  assert.match(page, /listOpsReceivables\(\{[\s\S]{0,400}?limit:\s*100/, '미수금 목록을 limit 100으로 읽지 않는다');
});

test('F07C ⑧ 연결 화면은 첫 쪽 100줄과 [더 보기]를 같은 상태 필터로 부르고 성공한 줄을 이어 붙인 목록에서 다시 그린다', () => {
  // 첫 쪽과 [더 보기] 두 호출이 limit 100과 같은 OPEN·BILLED 필터를 쓴다(계획 §3.5).
  const calls = callBlocks(page, 'listOpsReceivables');
  assert.ok(calls.length >= 2, `미수금 목록 호출이 첫 쪽 하나뿐이다(${calls.length}개)`);
  const withCursor = calls.filter((call) => /\bcursor\b/.test(call));
  const firstPage = calls.filter((call) => !/\bcursor\b/.test(call));
  assert.ok(firstPage.length >= 1, '커서 없는 첫 쪽 호출이 없다');
  assert.ok(withCursor.length >= 1, '[더 보기]가 커서를 넘겨 미수금 목록을 부르지 않는다');
  for (const [i, call] of [...firstPage, ...withCursor].entries()) {
    assert.match(call, /limit:\s*100/, `${i + 1}번째 미수금 목록 호출이 limit 100이 아니다`);
    assert.match(call, /status:\s*\['OPEN',\s*'BILLED'\]/, `${i + 1}번째 미수금 목록 호출이 같은 '처리할 미수금' 필터를 쓰지 않는다`);
  }

  // [더 보기]는 receivablesCursor·receivablesMoreBusy를 보고 이어 붙인다.
  const moreFn = functionBlock(page, 'appendReceivablePage(');
  assert.match(moreFn.text, /listOpsReceivables\(/, '[더 보기] 함수가 미수금 목록을 부르지 않는다');
  assert.match(moreFn.text, /receivablesCursor/, '[더 보기] 함수가 receivablesCursor를 쓰지 않는다');
  assert.match(moreFn.text, /receivablesMoreBusy/, '[더 보기] 함수가 receivablesMoreBusy로 두 번 부르기를 막지 않는다');
  assert.match(moreFn.text, /appendReceivablePage\(/, '[더 보기]가 받은 쪽을 이어 붙이지 않는다');
  assert.match(moreFn.text, /setReceivables\(/, '[더 보기]가 이어 붙인 줄을 목록에 넣지 않는다');
  assert.match(moreFn.text, /setReceivablesCursor\(/, '[더 보기]가 다음 커서를 갱신하지 않는다');
  assert.match(moreFn.text, /if \([^\n]*!receivablesCursor[^\n]*\)\s*return;/, '커서가 없는데 [더 보기]를 부를 수 있다');
  assert.match(moreFn.text, /if \([^\n]*receivablesMoreBusy[^\n]*\)\s*return;/, '더 읽는 중에 [더 보기]를 두 번 부를 수 있다');
  assert.ok((moreFn.text.match(/setReceivablesCursor\(/g) ?? []).length >= 2, '[더 보기]가 성공·같은 커서 두 갈래에서 커서를 갱신하지 않는다');

  // 같은 커서가 다시 오면 더 부르지 않고 오류를 보이며 커서를 비운다(guidelines §3).
  const repeated = ifBlock(page, /\brepeated\b/);
  assert.ok(repeated, '같은 커서 반복을 보는 분기가 없다');
  assert.ok(repeated.includes('미수금 목록을 더 읽지 못했습니다. 다시 불러와 주세요.'), '같은 커서 반복의 오류 글이 다르다');
  assert.match(repeated, /setNotice\(\{[\s\S]{0,80}?tone:\s*'bad'/, '같은 커서 반복을 오류 알림으로 보이지 않는다');
  assert.match(repeated, /setReceivablesCursor\(null\)/, '같은 커서 반복에서 다음 커서를 비우지 않는다');
  assert.doesNotMatch(repeated, /listOpsReceivables\(/, '같은 커서가 반복됐는데 더 부른다');

  // 표에는 nextCursor와 [더 보기]를 넘긴다(⑦의 props).
  const tableTags = [...page.matchAll(/<ReceivableTable\b/g)].map((m) => jsxTag(page, m.index));
  assert.equal(tableTags.length, 1, '미수금 표 부품을 한 번 쓰지 않는다');
  assert.match(tableTags[0], /nextCursor=\{receivablesCursor\}/, '미수금 표에 receivablesCursor를 넘기지 않는다');
  assert.match(tableTags[0], /onMore=\{[^}]*loadMoreReceivables/, '미수금 표의 [더 보기]에 loadMoreReceivables를 넘기지 않는다');

  // 동작 성공은 이어 붙인 목록에서 같은 receivableId 줄만 바꾼다(첫 쪽만 다시 그리지 않는다).
  assert.match(
    page,
    /setReceivables\(\(rows\) => rows\.map\(\(r\) => \(r\.receivableId === result\.row\.receivableId \? result\.row : r\)\)\)/,
    '동작 성공이 같은 미수금 줄만 바꾸지 않는다',
  );
});

test('F07R ① 정산 지급 승인 재인증은 회차 취소 기본 글 대신 지급 묶음 승인을 설명하고 act APPROVAL·패스키 흐름을 쓴다', () => {
  // 계획 §2의 지급 승인 안내 글(d5 §3.5·§7.10). 문구를 바꾸려면 정본 근거와 함께 계획을 고친다.
  const settlementDescription =
    '지급 묶음을 승인하면 결제사에 지급을 요청합니다. 지급한 돈은 결제사가 되돌려 주지 않습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요.';

  // 지급 승인 실행 함수(approveBatch) 안의 ops 호출로 그 함수를 자르고, onDone이 그 함수를 가리키는 대화상자를 고른다(RV-07).
  const exec = functionBlock(page, 'createOpsApprovalRequestApproval(');
  assert.equal(exec.name, 'approveBatch', '지급 승인 실행 함수가 approveBatch가 아니다');
  const reauthTags = [...page.matchAll(/<ReauthDialog\b/g)].map((m) => jsxTag(page, m.index));
  const reauth = reauthTags.find((tag) => onDoneReferences(tag, exec, page));
  assert.ok(reauth, '지급 승인 실행 함수 approveBatch를 ReauthDialog의 onDone에 넘기지 않는다');

  // 지급 승인은 회차 취소 기본 글이 아니라 결제사 지급 요청임을 설명한다(계획 §0.3·§2).
  const description = /(?:^|\s)description="([^"]*)"/.exec(reauth)?.[1];
  assert.ok(description !== undefined, '지급 묶음 승인 재인증에 description을 넘기지 않아 회차 취소 기본 글이 보인다');
  assert.equal(description, settlementDescription, '지급 묶음 승인 재인증의 description이 계획 §2의 글과 다르다');
  assert.doesNotMatch(description, /회차 취소/, '지급 묶음 승인 재인증이 회차 취소 기본 글을 그대로 쓴다');
  assert.match(reauth, /act="APPROVAL"/, '지급 묶음 승인 재인증에 act="APPROVAL"을 넘기지 않는다');

  // 공용 부품의 기본 글·APPROVAL 갈래·패스키 확인 흐름은 그대로다(계획 §0.2).
  const dialog = read('../../../features/admin-reauth/ReauthDialog.tsx');
  const reauthApi = read('../../../features/admin-reauth/api.ts');
  assert.ok(dialog.includes("const APPROVAL_DESCRIPTION = '회차 취소 확정은 되돌릴 수 없습니다."), '공용 기본 글이 회차 취소 확정 글이 아니다');
  assert.match(dialog, /description = APPROVAL_DESCRIPTION/, '공용 ReauthDialog가 기본 description으로 APPROVAL_DESCRIPTION을 쓰지 않는다');
  assert.match(dialog, /act === 'APPROVAL' \? await requestApprovalReauth\(/, 'ReauthDialog의 APPROVAL 갈래가 requestApprovalReauth를 부르지 않는다');
  assert.match(reauthApi, /export function requestApprovalReauth[\s\S]{0,160}act: 'APPROVAL'/, 'requestApprovalReauth가 act APPROVAL로 부르지 않는다');
  assert.match(reauthApi, /withPasskey: true/, '재인증 요청이 패스키 단계(withPasskey)를 요청하지 않는다');
  assert.match(reauthApi, /hasPasskeyFactor\(first\.factors\)/, '첫 응답 토큰에서 패스키 factor를 확인하지 않는다');
  assert.match(reauthApi, /hasPasskeyFactor\(second\.factors\)/, '패스키를 마친 토큰에서 패스키 factor를 확인하지 않는다');
});
