// 로그인 화면은 문서를 새로 열어 간다(ADR-0519 결정 4, ADR-0455와 같은 까닭, docs/frontend.md §5.14.1, SCR-020).
// 브라우저는 문서를 처음 연 주소의 CSP를 끝까지 쓴다. 로그인 화면만 사람 확인의 외부 출처를 받으므로(AS-10), 초대 화면에서 문서를 새로 열지 않고 옮겨 가면
// 사람 확인 창이 막힌다. 잠금 풀기 화면의 두 길은 unlock.test.mjs가 본다. 계획 FEAT-partner-account-security-2026-12-23 AS-10.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, open, serverOf, status } from '../../shared/lib/render.test.harness.mjs';
import { button, press, says } from '../../shared/lib/render.test.auth.mjs';

const openInvite = (t, hash, routes = {}) =>
  open(t, { pathname: '/invite', hash, server: serverOf(routes), screen: async (load) => (await load('_pages/partner-auth/ui/InvitePage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }) });
async function opensLoginDocument(s, name) {
  const node = button(s, name);
  assert.equal(node.getAttribute('data-next-link'), null, `[${name}]이 문서를 새로 열지 않아, 로그인 화면이 이 화면의 CSP를 이어 쓴다`);
  assert.equal((await s.click(node)) ?? s.moves.at(-1), '/login');
}

test('AS-10 ⑭ 쓸 수 없는 초대 링크 화면의 [로그인 화면으로 돌아가기]는 로그인 문서를 새로 연다', async (t) => {
  await opensLoginDocument(await openInvite(t, ''), '로그인 화면으로 돌아가기');
});

test('AS-10 ⑮ 초대를 마친 화면의 [로그인]은 로그인 문서를 새로 연다', async (t) => {
  const s = await openInvite(t, `#token=${'I'.repeat(43)}`, {
    'POST /v1/partner/auth/invitation-acceptances': ok({ acceptanceStep: 'A'.repeat(43), next: 'COMPLETE', emailMasked: 'ha***@haeoreum.example', role: 'partner_member', promoterName: '해오름컴퍼니', passkeyRequired: false, expiresInSeconds: 1800 }),
    'POST /v1/partner/auth/invitation-completions': status(204),
  });
  await s.until(() => s.buttons('계정 활성화하기').length === 1, '마지막 단계');
  await s.change(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')[0], true);
  await press(s, '계정 활성화하기');
  await says(s, '계정을 활성화했습니다');
  await opensLoginDocument(s, '로그인');
});
