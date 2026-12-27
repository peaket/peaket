// 판매 정책 화면(/events/[id]/policy)을 그려 보는 시험의 도우미(시험 전용, 계획 FEAT-partner-event-truth-2026-12-23 §5).
// 서버 대역은 core-svc application/sale-policy.ts의 저장 차례(중지 409 → 실무자 403 → 판 412 → 뜻 422)를 따르고,
// 뜻 검사는 서버와 같은 @peaket/validation의 parseSalePolicy를 그대로 부른다. 화면이 틀린 등급·회차로 저장하면 여기서 422가 난다.
import assert from 'node:assert/strict';
import { parseSalePolicy } from '@peaket/validation/sale-policy';
import { flat, isOff, nameOf, ok, optionsOf, status, textOf } from './render.test.harness.mjs';
import { MEMBER, SESSION } from './render.test.console.mjs';
import { alertsShown, bodyOf, button, buttons, field, fieldName, fill, says, squash } from './render.test.auth.mjs';
import { area, asked, badgesIn, choose, DETAIL, detailOf, draftOf, inMain, layoutOf, LISTS, openEvent, POLICY, buttonIn, SAVE, SEATMAP, select, selects, SEATMAP_NOT_CREATED } from './render.test.event.mjs';

/* ---------- 규칙과 명단 ---------- */

export const FAN = { key: 'lumen-fanclub-2026', name: '바다 팬클럽', memberCount: 12_345, lockedAt: null, destroyDueAt: '2027-02-09T00:00:00.000Z', uploadedAt: '2026-12-20T01:00:00.000Z', version: 1 };
export const CREW = { key: 'crew-2026', name: '후원 회원', memberCount: 80, lockedAt: null, destroyDueAt: '2027-02-09T00:00:00.000Z', uploadedAt: '2026-12-21T01:00:00.000Z', version: 1 };
export const listsOf = (...items) => ok({ items });

export const PRESALE = { version: 1, name: '팬 먼저 사기', rounds: 'ALL', during: { from: '2027-01-10T11:00:00.000Z', to: '2027-01-10T13:00:00.000Z' }, rule: { if: { fact: 'buyer.lists', has: FAN.key }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } };
export const NO_SAND = { version: 1, name: '모래석 막기', rounds: 'ALL', rule: { if: { fact: 'grade', eq: 't1' }, then: { deny: 'GRADE_NOT_ON_SALE' } } };
export const REFUND = { version: 1, name: '일주일 전 공제', rounds: 'ALL', refundFee: [{ daysLeft: { gte: 7, lte: 9 }, rate: 10 }] };

/** PostgreSQL의 jsonb처럼 칸의 차례를 바꿔 돌려준다(이름 길이, 그다음 글자 순). 글로 견주는 화면은 손대지 않은 규칙을 바뀌었다고 본다 */
export const jsonb = (v) => {
  if (Array.isArray(v)) return v.map(jsonb);
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]));
};

/* ---------- 서버 대역 ---------- */

/** 규칙을 들고 판을 세는 서버. db.saves에 받아들인 저장이 쌓인다. db.refuse에 답을 넣으면 그 답으로 거절한다 */
export function policyServer({ rules = [], version = 7, pending = false, detail = draftOf(), layout = layoutOf(), lists = [FAN, CREW], member = false, routes = {} } = {}) {
  const db = { rules, version, pending, detail, saves: [], refuse: null };
  const ctx = () => ({ rounds: db.detail.events.map(({ eventId, perPersonLimit }) => ({ eventId, perPersonLimit })), grades: layout?.priceTiers.map((t) => t.tierId) ?? [] });
  const save = async (req) => {
    if (db.refuse) return db.refuse(req);
    if (db.detail.saleReview === 'SUSPENDED') return status(409, 'production-suspended')();
    if (db.detail.hasApprovalHistory && member) return status(403, 'partner-admin-required')();
    if (req.headers['if-match'] !== `"${db.version}"`) return status(412, 'precondition-failed')();
    const { rules: sent } = await bodyOf(req, 'SalePolicyPut');
    const parsed = parseSalePolicy(JSON.parse(req.body).rules, ctx());
    if (!parsed.ok) return status(422, 'sale-policy-invalid', {}, { errors: parsed.errors })();
    assert.equal(sent.length, parsed.rules.length);
    const approved = db.detail.hasApprovalHistory;
    // 승인 이력이 있으면 변경분(pending_revision.salePolicy)에만 두고, 승인된 공연만 재승인 대기로 바꾼다(변경 반려는 다시 요청할 때까지 그대로다)
    const revised = approved ? { hasPendingRevision: true, pendingRevisionFields: [...new Set([...db.detail.pendingRevisionFields, 'salePolicy'])], ...(db.detail.saleReview === 'APPROVED' ? { saleReview: 'SUBMITTED' } : {}) } : {};
    Object.assign(db, { rules: JSON.parse(req.body).rules, version: db.version + 1, pending: approved, detail: { ...db.detail, ...revised } });
    db.saves.push(db.rules);
    return ok({ version: db.version, pending: db.pending })();
  };
  return {
    db,
    routes: {
      ...(member ? { [SESSION]: ok(MEMBER) } : {}),
      [DETAIL]: () => ok(db.detail)(),
      [SEATMAP]: layout ? ok(layout) : SEATMAP_NOT_CREATED,
      [POLICY]: () => ok({ rules: db.rules.map(jsonb), version: db.version, pending: db.pending })(),
      [LISTS]: listsOf(...lists),
      [SAVE]: save,
      ...routes,
    },
  };
}
export const approved = (over = {}) => detailOf(over);

export async function openPolicy(t, o = {}, page = {}) {
  const { db, routes } = policyServer(o);
  const s = await openEvent(t, 'policy', { ...page, routes });
  s.db = db;
  return s;
}

/* ---------- 화면 ---------- */

export const PUT_RULE = /규칙에 넣기/;
export const SAVE_ALL = '판매 정책 저장';
export const UNSAVED = /저장하지 않은 변경/;
export const LOCKED_RULE = '이 화면에서 고칠 수 없는 조건이 있습니다';
export const NO_LISTS = '올린 명단이 없습니다';

export const form = (s) => {
  const box = button(s, PUT_RULE).closest('section,[role="region"]');
  assert.ok(box, '[폼 값을 규칙에 넣기]가 구역 안에 있지 않다');
  return box;
};
export const simulation = (s) => area(s, '시뮬레이션');
export const lists = (s) => area(s, '판매 자격 명단');

const KINDS = { presale: /선예매/, grade: /등급 판매/, refund: /취소 공제율/ };
export const kindRadio = (s, kind) => {
  const found = s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && KINDS[kind].test(fieldName(s, n)));
  assert.equal(found.length, 1, `규칙 종류 '${kind}'가 하나가 아니다`);
  return found[0];
};
/** 새 규칙 폼을 연다 */
export async function startRule(s, kind) {
  await s.click(button(s, '새 규칙'));
  await s.check(kindRadio(s, kind));
}
/** 규칙 목록에서 이 이름의 nth번째 줄(0부터). 이름이 같은 규칙이 둘일 수 있다 */
function ruleRow(s, name, nth = 0) {
  const row = rulesOf(s, name).filter((r) => buttonIn(r, name) && buttonIn(r, /지우기/))[nth];
  assert.ok(row, `규칙 '${name}'의 ${nth + 1}번째 줄(고르기와 지우기 버튼)이 없다: ${s.shownText()}`);
  return row;
}
export const pickRule = async (s, name, nth) => s.click(nth === undefined ? pickButton(s, name) : buttonIn(ruleRow(s, name, nth), name));
const pickButton = (s, name) => {
  const [found] = buttons(s, name);
  assert.ok(found, `규칙 '${name}'을(를) 고르는 버튼이 없다: ${s.shownText()}`);
  return found;
};
export const NAME = '규칙 이름';
export const FROM = /적용 시작/;
export const TO = /적용 끝/;
export const LIMIT = /^1인 한도/;
export const RATE = /^공제율/;
export const listSelect = (s) => select(s, /명단/, form(s));
export const gradeSelect = (s) => select(s, /등급/, form(s));
export const val = (s, name) => field(s, name, form(s)).value;
export const set = (s, name, value) => fill(s, name, value, form(s));
export const putRule = (s) => s.click(button(s, PUT_RULE));

/** 맞는 새 규칙 하나를 넣는다(이름만 다르게) */
export async function addPresale(s, name, { list = FAN.name, limit = '1' } = {}) {
  await startRule(s, 'presale');
  await set(s, NAME, name);
  await set(s, FROM, '');
  await set(s, TO, '');
  await choose(s, listSelect(s), list);
  await set(s, LIMIT, limit);
  await putRule(s);
  assert.ok(ruleNames(s).includes(name), `규칙 '${name}'이(가) 들어가지 않았다: ${alertsShown(s)}`);
}
export async function addRefund(s, name, { from = '7', to = '9', rate = '10' } = {}) {
  await startRule(s, 'refund');
  await set(s, NAME, name);
  await set(s, /일수 이상/, from);
  await set(s, /일수 이하/, to);
  await set(s, RATE, rate);
  await putRule(s);
}

const STATES = ['저장 전', '재승인 대기', '변경 반려', '판매 중지', '승인', '초안'];
const HEAD_STATES = ['재승인 대기', '승인 대기', '판매 승인 대기', '변경 반려', '반려', '판매 중지', '판매 승인됨', '승인', '초안'];
/** 공연 머리의 판매 승인 상태: 규칙·명단·폼·시뮬레이션 밖에 있는 배지 */
export function headState(s) {
  const [main] = s.shown((n) => n.tag === 'main');
  const apart = [form(s), lists(s), simulation(s)];
  const found = badgesIn(main, HEAD_STATES, (n) => n.closest('tr,li,nav') === null && !apart.some((b) => b.contains(n)));
  assert.equal(found.length, 1, `머리의 상태가 하나가 아니다: ${found.join(' | ')}`);
  return found[0] === '판매 승인됨' ? '승인' : found[0];
}
/** 서버의 거부 코드·오류 이름·경로가 사람이 보는 글에 그대로 나오지 않는가 */
export const RAW = /PRESALE_ONLY|GRADE_NOT_ON_SALE|UNKNOWN_|LIMIT_ABOVE|WINDOW_INVALID|LIST_KEY_INVALID|RULE_|REFUND_|TOO_MANY|TOO_DEEP|SOMETHING_NEW|\/rule\/|\/during|\/refundFee|\/rounds|undefined|null|NaN|Invalid Date/;
/** 규칙 이름을 담은 줄들(표와 카드를 함께 그리면 둘 다) */
const rulesOf = (s, name) => inMain(s, (n) => (n.tag === 'tr' || n.tag === 'li') && !form(s).contains(n) && !lists(s).contains(n) && flat(n).some((b) => nameOf(b) === name));
/** 그 규칙의 상태. 표와 카드가 다르게 말하면 실패한다 */
export function stateOf(s, name) {
  const rows = rulesOf(s, name);
  assert.ok(rows.length > 0, `규칙 '${name}'의 줄이 없다: ${s.shownText()}`);
  const said = rows.map((r) => badgesIn(r, STATES).join('+'));
  assert.equal(new Set(said).size, 1, `규칙 '${name}'의 상태가 자리마다 다르다: ${said.join(' / ')}`);
  return said[0];
}
/** 목록에 보이는 규칙 이름(보이는 차례). 고르는 버튼의 이름이 규칙 이름이다 */
export function ruleNames(s) {
  const boxes = [form(s), lists(s)];
  const rows = inMain(s, (n) => n.tag === 'tr' && !boxes.some((b) => b.contains(n)) && flat(n).some((x) => x.tag === 'button'));
  return rows.map((r) => nameOf(flat(r).find((x) => x.tag === 'button' && !/지우기/.test(nameOf(x)))));
}
export const removeRule = (s, name, nth = 0) => s.click(buttonIn(ruleRow(s, name, nth), /지우기/));

/** 버튼이나 칸이 aria-describedby로 가리키는 보이는 글 */
export const reasonOf = (s, ...nodes) => squash(nodes.map((n) => s.described(n)).join(' '));

export const saveOff = (s) => isOff(button(s, SAVE_ALL));
/** 저장하고 답까지 기다린다. 서버가 받아들인 규칙을 돌려준다 */
export async function save(s) {
  const before = s.db.saves.length;
  assert.equal(saveOff(s), false, '[판매 정책 저장]이 꺼져 있다');
  await s.click(button(s, SAVE_ALL));
  await s.until(() => s.db.saves.length === before + 1 || alertsShown(s) !== '', '저장');
  assert.equal(s.db.saves.length, before + 1, `저장되지 않았다: ${alertsShown(s)}`);
  await s.settle();
  return s.db.saves.at(-1);
}
export const saves = (s) => asked(s, SAVE);
export const ready = (s, name = PUT_RULE) => s.until(() => buttons(s, name).length > 0 && !/불러오는 중|읽는 중/.test(s.shownText()), '판매 정책 화면');

/** 시각의 꼴을 지우고 견준다: 같은 순간이면 같다 */
export const instants = (rule) => (rule.during ? { ...rule, during: Object.fromEntries(Object.entries(rule.during).map(([k, v]) => [k, new Date(v).toISOString()])) } : rule);

export { alertsShown, button, buttons, field, fieldName, fill, optionsOf, says, selects, squash, textOf };
