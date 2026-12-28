// SCR-020 ④ 초대 수락 화면의 배선(d5 §6.1 ④, docs/frontend.md §4.1·§5.8, ASVS v5.0.0-14.3.3).
// 소스 글자를 보는 정적 검사다. 두 번 실행에도 초대 시작이 한 번인지와 단계 이동은 브라우저 확인이 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 주석을 뺀 코드. 주석의 낱말이 검사를 통과시키거나 막지 않게 한다 */
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const page = code('./InvitePage.tsx');
const live = ['./InviteLive.tsx', '../model/use-invite-acceptance.ts', '../model/use-invite-link.ts', '../api/invitation.ts'].map(code).join('\n');
const steps = code('./InviteSteps.tsx');
const SOURCES = { live, steps, token: code('../model/invite-token.ts'), flow: code('../model/invite-live.ts'), setup: code('../../../features/totp-setup/ui/TotpSetupValues.tsx'), qr: code('../../../features/totp-setup/model/setup-qr.ts'), passkey: code('../../../shared/api/passkey-registration.ts') };

test('SCR-020 ④ ?state=가 없으면 서버에 잇는 화면을 그리고, 보드 상태는 ?state=일 때만 그린다', () => {
  const at = page.indexOf("=== 'live'");
  assert.ok(at > 0 && at < page.indexOf("pv.state === '초대 만료'"), '실제 화면 판정이 보드 상태보다 먼저다');
  assert.match(page.slice(at), /^=== 'live'\) \{\s*return \(\s*<AuthFrame[^>]*>\s*<InviteLive \/>/);
  assert.match(page, /loginModeOf\(\{ state: readParam\(sp, 'state'\) \}\)/);
});

test('SCR-020 ④ 실제 화면에는 보드의 견본 값과 가짜 QR이 없다', () => {
  for (const [name, src] of Object.entries(SOURCES)) assert.doesNotMatch(src, /stellaOrg|previewHref|qrCells|자리 표시|entities\//, name);
  assert.match(SOURCES.setup, /<QrPattern matrix=\{setup\.qr\}/);
});

test('SCR-020 ④ [ASVS v5.0.0-14.3.3] 토큰·설정 키·복구 코드를 저장소·쿠키·로그에 남기지 않고, 화면이 직접 fetch하지 않는다', () => {
  for (const [name, src] of Object.entries(SOURCES)) {
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|\bcaches\b/, name);
    assert.doesNotMatch(src, /console\./, name);
    assert.doesNotMatch(src, /\bfetch\s*\(/, name);
    assert.doesNotMatch(src, /pushState|searchParams\.set/, name);
  }
});

test('SCR-020 ④ 주소의 토큰은 읽은 적이 없을 때만 읽고, QR 라이브러리는 늦게 가져온다', () => {
  assert.match(live, /if \(!linkRead\.current\) \{\s*linkRead\.current = true;\s*read\(/);
  assert.match(live, /forgetInviteLinkInRouter\(window\)/);
  assert.match(live, /addEventListener\('hashchange'/);
  assert.match(SOURCES.qr, /import\('qrcode'\)/);
  assert.doesNotMatch(Object.values(SOURCES).join('\n'), /from 'qrcode'/);
});

test('SCR-020 ④ [나중에 등록]은 필수가 아닐 때만 보이고, 활성화는 보관 확인 뒤에만 보낸다', () => {
  assert.match(live, /required=\{invitee\.passkeyRequired\}/);
  assert.match(steps, /\{required \? null : \(\s*<TextButton onClick=\{onSkip\}/);
  assert.match(steps, /if \(saved\) onComplete\(\);/);
  assert.equal((steps.match(/onComplete\(\)/g) ?? []).length, 1);
});
