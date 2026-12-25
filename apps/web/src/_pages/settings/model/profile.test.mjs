// SCR-017 계정 설정의 실제 흐름(⑦ 프로필·① 본인확인·④ 선택 동의)의 화면 규칙 시험.
// openapi GET /v1/identity/profile, PUT·DELETE /v1/identity/consents/{kind}, docs/features/identity.md §8 '계정 설정', FR-017, POL-019·023.
// 화면 부품(.tsx)은 node로 그리지 못하므로, 매핑·동의 저장 상태는 model/profile.ts의 순수 함수로 보고,
// 화면이 그 함수와 API 호출을 실제로 쓰는지는 소스로 본다(기존 state.test.mjs의 화면 연결 시험과 같은 방법).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  avatarText,
  consentBoardFrom,
  consentFailure,
  EMPTY_CONSENTS,
  formatPhone,
  formatVerifiedAt,
  isConsentSaved,
  loadFailure,
  maskPhone,
  MISSING,
  profileView,
  savedBookerText,
  withConsentFailure,
  withConsentStart,
  withConsentSuccess,
} from './profile.ts';

const PAGE = readFileSync(new URL('../ui/SettingsPage.tsx', import.meta.url), 'utf8');
const VIEW = readFileSync(new URL('../ui/AccountView.tsx', import.meta.url), 'utf8');
const LIVE = readFileSync(new URL('../ui/SettingsLive.tsx', import.meta.url), 'utf8');

// ── ① 프로필 매핑·마스킹 ──
test('SCR-017 ⑦ 프로필은 서버 값(이름·회원 코드·본인확인·가린 휴대폰·저장된 예매자)을 그리고 없는 값은 —다', () => {
  const p = profileView({
    nickname: '지민',
    memberCode: 'PK7-42Q9',
    verified: true,
    // 한국 시각으로 다음 날이 되는 시각(UTC 16:00)
    verifiedAt: '2026-10-01T16:00:00.000Z',
    phoneMasked: '010-****-5678',
    savedBookerName: '김지민',
    savedBookerPhone: '01012345678',
    consents: [],
  });
  assert.deepEqual(p, {
    nickname: '지민',
    memberCode: 'PK7-42Q9',
    verified: true,
    verifiedAt: '2026-10-02',
    phoneMasked: '010-****-5678',
    savedBookerName: '김지민',
    savedBookerPhone: '010-1234-5678',
  });

  // 없는 값은 '—'다. 본인확인을 마치지 않았으면 인증한 날도 '—'다
  const empty = profileView({ nickname: null, memberCode: '', verified: false, verifiedAt: '2026-10-01T00:00:00.000Z' });
  assert.equal(empty.nickname, MISSING);
  assert.equal(empty.memberCode, MISSING);
  assert.equal(empty.verifiedAt, MISSING);
  assert.equal(empty.phoneMasked, MISSING);
  assert.equal(empty.savedBookerName, MISSING);
  assert.equal(empty.savedBookerPhone, MISSING);
  assert.equal(savedBookerText(empty), MISSING);
  assert.equal(avatarText(empty.nickname), MISSING);

  // 화면은 서버가 준 가린 번호를 그대로 쓰고, 원문 숫자가 와도 그대로 보이지 않는다(계약 밖 응답 방어)
  assert.equal(maskPhone('010-****-5678'), '010-****-5678');
  assert.equal(maskPhone('01012345678'), '010-****-5678');
  assert.equal(formatPhone('010-1234-5678'), '010-1234-5678');
  assert.equal(formatPhone(null), MISSING);
  assert.equal(formatVerifiedAt('모름'), MISSING);
  assert.equal(savedBookerText(p), '김지민 · 010-1234-5678');

  // 화면 부품이 이 값을 쓴다(목업 PROFILE을 직접 쓰지 않는다)
  assert.match(VIEW, /\{profile\.nickname\}/);
  assert.match(VIEW, /\{profile\.memberCode\}/);
  assert.match(VIEW, /\{profile\.phoneMasked\}/);
  assert.match(VIEW, /\{savedBookerText\(profile\)\}/);
});

// ── ② 선택 동의 토글 ──
test('SCR-017 ④ 선택 동의는 프로필의 동의 목록으로 켜짐을 그리고, 저장 중에는 두 번째 누름을 받지 않는다', () => {
  const board = consentBoardFrom([
    { kind: 'TERMS' },
    { kind: 'MARKETING', noticeVersion: '2026-11-01', agreedAt: '2026-11-02T00:00:00.000Z' },
  ]);
  assert.deepEqual(board.values, { MARKETING: true, MARKETING_USE: false, PRIVACY_PHONE: false, CI_LINKAGE: false });

  const started = withConsentStart(EMPTY_CONSENTS, 'MARKETING', true);
  assert.equal(started.values.MARKETING, true);
  assert.equal(started.saving, 'MARKETING');
  // 저장 중 연타: 다른 종류도, 같은 종류도 새 저장을 시작하지 않는다
  assert.equal(withConsentStart(started, 'PRIVACY_PHONE', true), started);
  assert.equal(withConsentStart(started, 'MARKETING', false), started);

  const saved = withConsentSuccess(started, 'MARKETING');
  assert.deepEqual(saved, { values: { MARKETING: true, MARKETING_USE: false, PRIVACY_PHONE: false, CI_LINKAGE: false }, saving: null, error: null });

  // 같은 판의 동의를 다시 보낸 200(멱등)과 끄기의 204는 모두 저장 성공이다. 같은 답이 두 번 와도 화면은 같다
  assert.equal(isConsentSaved(200), true);
  assert.equal(isConsentSaved(204), true);
  assert.deepEqual(withConsentSuccess(saved, 'MARKETING'), saved);

  // 화면은 실제 PUT·DELETE를 부르고, 스위치는 저장 중에 꺼진다(연타 방지)
  assert.match(LIVE, /putIdentityConsent\(kind\)/);
  assert.match(LIVE, /deleteIdentityConsent\(kind\)/);
  assert.match(LIVE, /isConsentSaved\(r\.status\)/);
  // 휴대폰 번호 수집을 끄면 서버가 번호도 비우므로 가린 연락처를 곧바로 지운다
  assert.match(LIVE, /kind === 'PRIVACY_PHONE' && !next/);
  assert.match(VIEW, /disabled=\{binding\.disabled \|\| saving\}/);
  assert.match(VIEW, /aria-busy=\{saving \|\| undefined\}/);
  // 마케팅은 알림 수신, 휴대폰 번호 수집은 프로필의 연락처 아래에 있다
  assert.match(VIEW, /id="sw-mkt" kind="MARKETING"/);
  assert.match(VIEW, /id="sw-mkt-use" kind="MARKETING_USE"/);
  assert.match(VIEW, /id="sw-phone-consent" kind="PRIVACY_PHONE"/);
  // 연계정보 동의는 본인확인 절에서 철회한다(개인정보 보호법 제38조 제4항, ADR-0550). 켜는 곳은 본인확인 시작 화면이라 여기서는 끄기만 한다
  const CI = readFileSync(new URL('../ui/CiConsentRow.tsx', import.meta.url), 'utf8');
  assert.match(VIEW, /<CiConsentRow binding=\{consents\}/);
  assert.match(CI, /id="sw-ci-consent"/);
  assert.match(CI, /binding\.onToggle\('CI_LINKAGE', false\)/);
});

// ── ③ 실패 원복 ──
test('SCR-017 ④ 선택 동의 저장이 실패하면 낙관적으로 바꾼 값을 되돌리고 오류 문구(5xx는 문의 번호)를 보인다', () => {
  const started = withConsentStart(EMPTY_CONSENTS, 'PRIVACY_PHONE', true);
  const failed = withConsentFailure(started, 'PRIVACY_PHONE', false, '설정을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요', 'trc-500');
  assert.equal(failed.values.PRIVACY_PHONE, false);
  assert.equal(failed.saving, null);
  assert.deepEqual(failed.error, { kind: 'PRIVACY_PHONE', text: '설정을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요', traceId: 'trc-500' });

  // 5xx는 문의 번호를 싣고, 4xx·429는 서버 title을 옮기지 않는다
  assert.deepEqual(consentFailure({ status: 500, traceId: 'trc-9' }), {
    kind: 'error',
    text: '설정을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요',
    traceId: 'trc-9',
  });
  assert.equal(consentFailure({ status: 429, traceId: 'trc-429' }).traceId, undefined);
  assert.match(consentFailure({ status: 429 }).text, /잠시 뒤/);

  // 화면은 실패에서 되돌리고, 같은 줄에 role="alert"로 알린다
  assert.match(LIVE, /setBoard\(\(b\) => withConsentFailure\(b, kind, previous, failure\.text, failure\.traceId\)\)/);
  assert.match(VIEW, /role="alert"/);
  assert.match(VIEW, /문의 번호 <span className="mono">\{error\.traceId\}<\/span>/);
});

// ── ④ 401 ──
test('SCR-017 401(갱신 뒤에도)은 로그인 화면으로 보내고, 프로필·동의 어느 쪽 실패도 같은 규칙을 쓴다', () => {
  assert.deepEqual(loadFailure({ status: 401 }), { kind: 'login' });
  assert.deepEqual(consentFailure({ status: 401 }), { kind: 'login' });
  // 5xx·연결 실패는 로그인 화면으로 보내지 않는다
  assert.equal(loadFailure({ status: 503 }).kind, 'error');
  assert.equal(loadFailure(new TypeError('Failed to fetch')).kind, 'error');

  assert.match(LIVE, /loginHrefAfterRefresh\(SETTINGS_PATH\)/);
  assert.match(LIVE, /window\.location\.assign\(/);
  assert.match(LIVE, /f\.kind === 'login' \|\| isUnauthorizedError\(e\)/);
});

// ── ⑤ 미리보기 유지 ──
test('SCR-017 미리보기(?state=)는 기존 보드를 유지하고, 실제 경로에는 목업 ME·PROFILE을 넘기지 않는다', () => {
  // 미리보기 상태·전환기는 그대로다
  assert.match(PAGE, /resolvePreviewState\(sp, SCR017_STATES, '기본'\)/);
  assert.match(PAGE, /<PreviewSwitcher path=\{SETTINGS_PATH\} states=\{SCR017_STATES\}/);
  assert.match(PAGE, /<SettingsFlows\s+key=\{state\}/);
  assert.match(PAGE, /<AccountView\s+profile=\{PREVIEW_PROFILE\}/);
  // 실제 경로는 별도 클라이언트 부품이 서버 값으로 그린다
  assert.match(PAGE, /<SettingsLive restricted=\{v\.restricted\} \/>/);
  assert.match(LIVE, /^'use client';/m);
  assert.match(LIVE, /getIdentityProfile\(\)/);
  assert.match(LIVE, /withFanRefresh/);
  assert.doesNotMatch(LIVE, /\bME\b|PROFILE\.|PREVIEW_PROFILE|withdrawQuote|DEVICE_SESSIONS|LINKED_PROVIDERS/);
  assert.doesNotMatch(VIEW, /@\/entities\/me/);
  // 실제 경로의 셸·재인증 창에 목업 제공자(카카오)를 넘기지 않는다
  assert.match(PAGE, /const provider = live \? UNKNOWN_PROVIDER : PROVIDER_INFO\[ME\.provider\]/);
  // 오프라인 안내와 다시 시도를 그린다
  assert.match(LIVE, /const offline = useOffline\(\)/);
  assert.match(VIEW, /인터넷 연결이 끊겼습니다/);
  assert.match(VIEW, /다시 시도/);
});
