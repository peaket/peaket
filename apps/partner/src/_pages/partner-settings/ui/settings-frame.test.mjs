// SCR-020 설정 안쪽 메뉴 중복 제거·제목 옆 안내 아이콘 시험. 화면 문구·구조를 소스로 확인한다.
// 정본: docs/design/d5-screen-blueprint.md §6.1, docs/frontend.md §2.5.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const frame = read('./SettingsFrame.tsx');
const shell = read('../../../../../../packages/ds/src/components/PartnerShell/PartnerShell.tsx');
const shellFrame = read('../../../widgets/partner-shell/ShellFrame.tsx');
const tip = read('../../../shared/ui/info-tip.ts');
const globals = read('../../../_app/styles/globals.css');

test('SCR-020 설정 화면 안쪽에 같은 메뉴 카드·탭을 다시 그리지 않는다', () => {
  assert.doesNotMatch(frame, /aria-label="설정 메뉴"/);
  assert.doesNotMatch(frame, /tabs-scroll/);
  assert.doesNotMatch(frame, /const MENU/);
  assert.doesNotMatch(frame, /\bLink\b/);
  assert.match(frame, /\{children\}/);
});

test('SCR-020 설정 메뉴는 바깥 파트너 셸이 맡고 팀 계정은 파트너 관리자에게만 보인다', () => {
  assert.match(shell, /key: "team", label: "팀 계정", icon: "ic-users", group: "settings"/);
  // 역할에 따라 보이고 숨는 동작은 _app/layouts/member-role.test.mjs(SA-06)와 widgets/partner-shell/preview-shell.test.mjs(SA-12 ③)가 그려서 본다
  assert.match(shellFrame, /if \(pathname\.startsWith\('\/settings\/team'\)\) return 'team'/);
  assert.match(shellFrame, /team: routes\.settingsTeam\(\)/);
});

test('파트너 화면 제목 설명은 동그란 i 아이콘으로 옮기고 hover·초점에 툴팁으로 보인다', () => {
  for (const file of [
    '../ui/AccountPage.tsx',
    '../ui/SellerPage.tsx',
    '../ui/PayoutPage.tsx',
    '../ui/live/PayoutLive.tsx',
    '../ui/seller-live-view.ts',
    '../../partner-home/ui/PartnerHomePage.tsx',
    '../../partner-home/ui/live-view.ts',
    '../../product-builder/ui/ProductBuilderPage.tsx',
    '../../product-builder/ui/routes.tsx',
    '../../webhooks/ui/WebhooksPage.tsx',
    '../../webhooks/ui/live/WebhooksLive.tsx',
    '../../event-wizard/ui/LiveSaleReview.tsx',
  ]) {
    assert.match(read(file), /(<InfoTip\b|h\(InfoTip,)/, file);
  }
  assert.match(tip, /className: 'ic ic-info ic-16'/);
  assert.match(tip, /role: 'tooltip'/);
  assert.match(tip, /onMouseEnter: \(\) => setOpen\(true\)/);
  assert.match(tip, /onFocus: \(\) => setOpen\(true\)/);
  assert.match(tip, /e\.key === 'Escape'/);
  assert.match(tip, /'aria-label': `\$\{label\} 안내`/);
  assert.match(globals, /\.partner-info-tip-bubble\.is-open/);
});
