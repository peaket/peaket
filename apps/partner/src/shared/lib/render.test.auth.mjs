// 로그인·계정 보안 화면을 그려 보는 시험의 공용 도우미(시험 전용, 계획 FEAT-partner-account-security-2026-12-23 §5).
// 칸과 버튼은 사람이 읽는 이름으로 찾는다. 서버 대역의 답은 identity-svc modules/admin/inbound의 컨트롤러가 내는 상태 코드·오류 이름·확장 칸이고,
// 나가는 본문과 돌려주는 답은 packages/contracts의 스키마로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isHidden, isOff, nameOf, offline, shownTextOf, status, textOf } from './render.test.harness.mjs';

const CONTRACTS = new URL('../../../../../packages/contracts/src/gen/openapi/model/', import.meta.url);
/** 계약 스키마 하나(예: 'AdminPasskeyList') */
export async function contractOf(name) {
  const file = `${name[0].toLowerCase()}${name.slice(1)}.zod.ts`;
  return (await import(new URL(file, CONTRACTS).href))[name];
}
/** 보낸 본문을 계약으로 확인하고 돌려준다 */
export async function bodyOf(call, name) {
  assert.ok(call, `${name}을 담은 요청이 나가지 않았다`);
  return (await contractOf(name)).parse(JSON.parse(call.body));
}

export const squash = (text) => text.replace(/\s+/g, ' ').trim();
const matches = (name, wanted) => (wanted instanceof RegExp ? wanted.test(name) : name === wanted);
export const one = (nodes, what) => {
  assert.equal(nodes.length, 1, `${what}이(가) 하나가 아니다(${nodes.length}개)`);
  return nodes[0];
};

/** 입력 칸의 이름: aria-label, 가리키는 label, 감싼 label, aria-labelledby */
export function fieldName(s, node) {
  const label = node.getAttribute('aria-label');
  if (label) return label;
  const by = (node.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
  if (by.length > 0) return squash(s.all((n) => by.includes(n.id)).map(textOf).join(' '));
  const tied = s.all((n) => n.tag === 'label' && node.id && n.getAttribute('for') === node.id)[0] ?? node.closest('label');
  return tied ? squash(textOf(tied)) : '';
}
/** 보이는 입력 칸. box를 주면 그 안에서만 */
export const fields = (s, name, box) => s.shown((n) => ['input', 'textarea'].includes(n.tag) && (!box || box.contains(n)) && matches(fieldName(s, n), name));
export const field = (s, name, box) => {
  const found = fields(s, name, box);
  assert.equal(found.length, 1, `'${name}' 칸이 하나가 아니다(${found.length}개). 보이는 글: ${s.shownText()}`);
  return found[0];
};
export const fill = async (s, name, value, box) => s.change(field(s, name, box), value);
export const buttons = (s, name, box) => s.shown((n) => (n.tag === 'button' || n.tag === 'a') && (!box || box.contains(n)) && matches(nameOf(n), name));
export const button = (s, name, box) => {
  const found = buttons(s, name, box);
  assert.equal(found.length, 1, `[${name}]이(가) 하나가 아니다(${found.length}개). 보이는 것: ${s.shown((n) => n.tag === 'button' || n.tag === 'a').map(nameOf).join(' | ')}`);
  return found[0];
};
export const press = (s, name, box) => s.click(button(s, name, box));

export const alertsShown = (s) => squash(s.shown((n) => n.getAttribute('role') === 'alert').map(shownTextOf).join('\n'));
/** 보였던 그림 가운데 하나라도 이 글을 보였는가(잠깐 떴다 사라지는 알림까지) */
export const everSaid = (s, words) => (s.tree(), s.frames.some((f) => squash(shownTextOf(f)).includes(words)));
export const says = (s, words, what = `'${words}'`) => s.until(() => (words instanceof RegExp ? words.test(s.shownText()) : s.shownText().includes(words)), what);

export const dialogs = (s) => s.shown((n) => ['dialog', 'alertdialog'].includes(n.getAttribute('role')) && n.getAttribute('aria-modal') === 'true');
export const dialog = (s) => one(dialogs(s), '열린 대화상자');
const NOT_GOING_ON = /닫기|취소|보기|이전|로그아웃/;
/** 대화상자에서 다음으로 가는 버튼(닫기·보기 토글이 아닌 것 가운데 마지막). 단계마다의 이름은 구현이 정한다 */
export const goOn = (s) => {
  const found = flat(dialog(s)).filter((n) => n.tag === 'button' && !isHidden(n) && !NOT_GOING_ON.test(nameOf(n)));
  assert.ok(found.length > 0, `대화상자에 다음으로 가는 버튼이 없다: ${squash(textOf(dialog(s)))}`);
  return s.click(found.at(-1));
};

/** 주소에 적히는 꼴을 풀어 낸 글들: 빈칸은 %20이나 +로 적히고, next처럼 주소 안의 주소는 겹쳐 적힌다 */
function decodings(text) {
  const found = [text];
  for (let i = 0; i < 3; i += 1) {
    const before = found.at(-1);
    const after = before.replace(/\+/g, ' ').replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
    if (after === before) break;
    found.push(after);
  }
  return found;
}
/** 비밀 값이 주소·기록의 상태·저장소·쿠키·콘솔과 요청 주소에 남지 않았는가 */
export function leavesNoTrace(s, secrets) {
  const places = {
    주소: [s.window.location.href, ...s.addresses, ...s.moves],
    '기록의 상태': [...s.historyStates, JSON.stringify(s.window.history.state) ?? ''],
    저장소: [s.localStorage, s.sessionStorage].flatMap((x) => Array.from({ length: x.length }, (_, i) => `${x.key(i)}=${x.getItem(x.key(i))}`)),
    쿠키: [s.window.document.cookie],
    콘솔: s.logs,
    '요청 주소': s.server.calls.map((c) => c.path + c.query),
  };
  for (const secret of secrets) {
    for (const [place, texts] of Object.entries(places)) {
      for (const text of texts) assert.ok(!decodings(text).some((form) => form.includes(secret)), `${place}에 비밀 값이 남았다`);
    }
  }
}
/** 화면이 이 값들을 더 들고 있지 않은가 */
export function forgets(s, secrets) {
  for (const [i, secret] of secrets.entries()) assert.equal(s.remembers(secret), false, `화면이 ${i + 1}번째 비밀 값을 아직 들고 있다`);
}

/* ---------- 비밀번호 바꾸기 폼(카드와 내 계정이 함께 쓴다) ---------- */

export const CHANGE = 'POST /v1/partner/auth/password-changes';
export const REFRESH = 'POST /v1/partner/auth/access-tokens';
export const CURRENT = 'old-Pa55 강가의 회색 돌';
export const NEW = 'quiet river 함께 걷는 종이배';
export const CURRENT_FIELD = '지금 비밀번호';
export const NEW_FIELD = '새 비밀번호';
/** 두 번째 칸. 이름은 '새 비밀번호'로 시작한다(초대 수락 화면은 '새 비밀번호 다시 입력') */
export const AGAIN_FIELD = /^새 비밀번호 .+/;
const SEND = '비밀번호 바꾸기';

export async function fillChange(s, box, { current = CURRENT, next = NEW, again = next } = {}) {
  await fill(s, CURRENT_FIELD, current, box());
  await fill(s, NEW_FIELD, next, box());
  await fill(s, AGAIN_FIELD, again, box());
}
export const sendChange = (s, box) => press(s, SEND, box());
export const changes = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === CHANGE);

const HINT = '서로 관계없는 낱말 여러 개를 이은 문장이나 비밀번호 관리자가 만든 값을 쓰세요';
/** admin-password-change.controller.ts의 REJECTED 답 */
export const rejected = (reason, detail) => status(422, 'password-rejected', {}, { detail, reason, advice: HINT });
const locked = (more) => status(423, 'admin-account-locked', more.retryAfterSeconds ? { 'retry-after': String(more.retryAfterSeconds) } : {}, more);
export const TIMED = locked({ lock: 'TIMED', retryAfterSeconds: 900 });
export const PROTECT = locked({ lock: 'PROTECT' });
export const UNAVAILABLE = status(503, 'admin-login-unavailable', { 'retry-after': '5' });
export const BUSY = status(429, 'admin-login-busy', { 'retry-after': '1' });

/** 칸이 가리키는 오류 글(aria-describedby로 이어진 alert). 늘 있는 안내 글은 세지 않는다 */
const errorOf = (s, box, name) => {
  const ids = (field(s, name, box()).getAttribute('aria-describedby') ?? '').split(/\s+/);
  const isAlert = (n) => n.getAttribute('role') === 'alert';
  return squash(s.shown((n) => ids.includes(n.id) && (n.closest('[role="alert"]') !== null || flat(n).some(isAlert))).map(shownTextOf).join(' '));
};
const FAILURES = [
  ['지금 비밀번호 틀림', status(422, 'current-password-invalid'), /지금 비밀번호가 맞지 않습니다/, { near: CURRENT_FIELD, clears: true }],
  ['거절: 흔한 비밀번호', rejected('COMMON', '너무 흔한 비밀번호입니다'), /너무 흔한 비밀번호입니다/, { near: NEW_FIELD, hint: true }],
  ['거절: 유출', rejected('BREACHED', '유출된 적이 있는 비밀번호입니다'), /유출된 적이 있는 비밀번호입니다/, { near: NEW_FIELD, hint: true }],
  ['거절: 맥락 말', rejected('CONTEXT', '서비스·회사·계정 이름에 숫자나 기호만 붙인 비밀번호는 쓸 수 없습니다'), /서비스·회사·계정 이름에 숫자나 기호만 붙인 비밀번호는 쓸 수 없습니다/, { near: NEW_FIELD, hint: true }],
  ['거절: 길이', rejected('TOO_SHORT', '15자 이상이어야 합니다'), /15자 이상이어야 합니다/, { near: NEW_FIELD, hint: true }],
  ['거절: 지금 비밀번호와 같음', rejected('SAME_AS_CURRENT', '지금 비밀번호와 다른 비밀번호를 정해 주세요'), /지금 비밀번호와 (다른|같은)/, { near: NEW_FIELD }],
  ['거절: 화면이 모르는 이유', rejected('SOMETHING_NEW', 'raw-server-detail'), /비밀번호/, { near: NEW_FIELD }],
  ['유출 목록에 닿지 못함(503)', UNAVAILABLE, /지금은 비밀번호를 확인할 수 없습니다\. 잠시 뒤 다시 시도해 주세요/, { near: NEW_FIELD }],
  ['시간 잠금(423)', TIMED, /계정이 15분 동안 잠겼습니다/, { stops: true }],
  ['보호 잠금(423)', PROTECT, /보안을 위해 계정을 잠갔습니다/, { stops: true, never: /\d+분|코드|\d+번|실패/ }],
  ['바쁨(429)', BUSY, /다시 시도/, {}],
  ['500', status(500), /다시 시도/, {}],
  ['연결 실패', offline, /다시 시도/, {}],
];

/**
 * 비밀번호 바꾸기 폼 하나의 시험들. open(t, routes)는 { s, box }를 준다: box()는 지금 폼이 있는 자리다.
 * id는 시험 이름의 앞머리, sees(s)는 바꾼 뒤의 화면을 기다린다
 */
export function changeFormTests(id, where, { open, sees }) {
  const marks = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔';
  let n = 0;
  const name = (what) => `${id} ${marks[n++]} ${where}: ${what}`;

  for (const [what, answer, words, { near, clears = false, hint = false, stops = false, never }] of FAILURES) {
    test(name(`${what}을 가려 보이고 새 비밀번호를 지우지 않는다`), async (t) => {
      const { s, box } = await open(t, { [CHANGE]: answer });
      await fillChange(s, box);
      await sendChange(s, box);
      await s.until(() => words.test(alertsShown(s)), `${what}의 글`);
      if (near) {
        assert.match(errorOf(s, box, near), words, '그 칸이 오류 글을 가리키지 않는다');
        const other = near === CURRENT_FIELD ? NEW_FIELD : CURRENT_FIELD;
        assert.doesNotMatch(errorOf(s, box, other), words, `${other} 칸도 같은 오류를 가리킨다`);
      }
      if (hint) assert.ok(s.shownText().includes(HINT), '어떤 비밀번호가 좋은지 알리지 않는다');
      if (never) assert.doesNotMatch(alertsShown(s), never);
      assert.doesNotMatch(s.shownText(), /undefined|null|raw-server-detail|SOMETHING_NEW|password-rejected|admin-/);
      assert.equal(changes(s).length, 1);
      // 잠긴 때(423)도 폼을 두고 값을 지우지 않는다. 지금 비밀번호는 틀린 때만 지운다
      assert.equal(field(s, NEW_FIELD, box()).value, NEW);
      assert.equal(field(s, AGAIN_FIELD, box()).value, NEW);
      assert.equal(field(s, CURRENT_FIELD, box()).value, clears ? '' : CURRENT);
      if (!stops) {
        // 그 자리에서 고쳐 다시 보낼 수 있다
        s.server.routes[CHANGE] = status(204);
        if (clears) await fill(s, CURRENT_FIELD, CURRENT, box());
        await sendChange(s, box);
        await sees(s);
        assert.equal(changes(s).length, 2);
      }
      leavesNoTrace(s, [CURRENT, NEW]);
    });
  }

  for (const [what, values, words] of [
    ['두 번 적은 값이 다르면', { again: `${NEW}!` }, /두 비밀번호가 다릅니다/],
    ['새 비밀번호가 14자면', { next: '열네 글자짜리 새 비번 4' }, /15자 이상/],
    ['지금 비밀번호를 비우면', { current: '' }, /지금 비밀번호/],
  ]) {
    test(name(`${what} 보내지 않고 까닭을 보인다`), async (t) => {
      if (values.next) assert.equal(values.next.length, 14);
      const { s, box } = await open(t, { [CHANGE]: status(204) });
      await fillChange(s, box, values);
      await sendChange(s, box);
      assert.match(alertsShown(s), words);
      assert.deepEqual(changes(s), []);
      assert.equal(field(s, NEW_FIELD, box()).value, values.next ?? NEW);
    });
  }

  test(name('15자는 받고, 적은 그대로 한 번만 보낸다. 답을 기다리는 동안 다시 누르거나 Enter를 쳐도 같다'), async (t) => {
    const next = ' 앞뒤 빈칸도 내 비밀번호 ';
    assert.equal(next.length, 15);
    const answer = held(status(204));
    const { s, box } = await open(t, { [CHANGE]: answer });
    await fillChange(s, box, { next });
    const send = button(s, SEND, box());
    await Promise.all([s.click(send), s.click(send)]);
    await s.click(send);
    const input = fields(s, NEW_FIELD, box())[0];
    if (input && !isOff(input)) {
      input.focus();
      await s.key('Enter');
    }
    assert.equal(changes(s).length, 1);
    assert.deepEqual(await bodyOf(changes(s)[0], 'AdminPasswordChangeCreate'), { currentPassword: CURRENT, newPassword: next });
    answer.release();
    await sees(s);
    assert.equal(changes(s).length, 1);
  });

  test(name('[ASVS v5.0.0-6.2.7] 붙여넣기와 비밀번호 관리자를 막지 않고, 적은 값을 볼 수 있다'), async (t) => {
    const { s, box } = await open(t, {});
    for (const [label, complete] of [[CURRENT_FIELD, 'current-password'], [NEW_FIELD, 'new-password'], [AGAIN_FIELD, 'new-password']]) {
      const input = field(s, label, box());
      assert.equal(input.getAttribute('type'), 'password');
      assert.equal(input.getAttribute('autocomplete') ?? input.props.autoComplete, complete);
      assert.equal(input.props.onPaste, undefined);
    }
    for (const label of [CURRENT_FIELD, NEW_FIELD]) {
      await press(s, `${label} 보기`, box());
      assert.equal(field(s, label, box()).getAttribute('type'), 'text');
    }
  });

  test(name('[ASVS v5.0.0-14.3.3] 바꾸고 나면 비밀번호가 화면의 메모리·저장소·주소·콘솔에 남지 않는다'), async (t) => {
    const { s, box } = await open(t, { [CHANGE]: status(204) });
    await fillChange(s, box);
    assert.equal(s.remembers(NEW), true, '도우미가 적은 값을 찾지 못한다');
    await sendChange(s, box);
    await sees(s);
    forgets(s, [CURRENT, NEW]);
    leavesNoTrace(s, [CURRENT, NEW]);
  });

  test(name('AS-04 401이면 토큰을 한 번 갱신해 같은 본문을 다시 보낸다'), async (t) => {
    const { s, box } = await open(t, { [REFRESH]: status(204) });
    s.server.routes[CHANGE] = () => (s.server.count('POST', '/v1/partner/auth/access-tokens') === 0 ? status(401, 'unauthorized') : status(204))();
    await fillChange(s, box);
    await sendChange(s, box);
    await sees(s);
    assert.deepEqual(s.server.writes(), [CHANGE, REFRESH, CHANGE]);
    assert.equal(changes(s)[1].body, changes(s)[0].body);
    assert.deepEqual(s.moves, []);
  });

  test(name('AS-04 갱신이 거절되면 보던 주소를 싣고 로그인 화면으로 간다'), async (t) => {
    const { s, box } = await open(t, { [CHANGE]: status(401, 'unauthorized'), [REFRESH]: status(401, 'unauthorized') });
    await fillChange(s, box);
    await sendChange(s, box);
    await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
    assert.deepEqual(s.moves, ['/login?next=%2Fsettings%2Faccount']);
    assert.deepEqual(s.server.writes(), [CHANGE, REFRESH]);
    leavesNoTrace(s, [CURRENT, NEW]);
  });

  test(name('AS-04 갱신이 잠시 안 되면 화면에 머물러 다시 할 수 있다'), async (t) => {
    const { s, box } = await open(t, { [CHANGE]: status(401, 'unauthorized'), [REFRESH]: status(503) });
    await fillChange(s, box);
    await sendChange(s, box);
    await s.until(() => alertsShown(s) !== '', '실패 글');
    assert.doesNotMatch(alertsShown(s), /지금 비밀번호가 맞지 않습니다/);
    assert.deepEqual(s.moves, []);
    s.server.routes[CHANGE] = status(204);
    await sendChange(s, box);
    await sees(s);
  });
}
