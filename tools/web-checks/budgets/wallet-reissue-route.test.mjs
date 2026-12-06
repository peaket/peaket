// 부스 재발급 경로 분리 가드(CIFIX-WB ⑥, F-05-2 F-05-11, docs/frontend.md §5.8 '월렛'·§5.14.1, 소유자 결정 H-1).
// 월렛 첫 화면에서 BoothReissueLive(→entities/wallet의 Dexie, qr-matrix의 qrcode)를 빼고 /my/tickets/[ticketId]/reissue로 옮긴다.
// 소스 글자만 보지 않고 ⓐ 새 경로·_pages 조각 ⓑ 월렛 두 파일에 BoothReissueLive를 가져오는 문(정적·동적)·JSX가 없는지
// ⓒ 월렛이 /reissue 링크를 그리는지 ⓓ 보안 경로 표·예산 경로 표에 새 경로가 있는지를 함께 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from '../lib/canon.mjs';
import { ROWS, routeBudgetTable } from './routes.mjs';

const read = (path) => readFileSync(join(repoRoot, path), 'utf8');
const exists = (path) => existsSync(join(repoRoot, path));

const APP_PAGE = 'apps/web/app/(request)/my/tickets/[ticketId]/reissue/page.tsx';
const PAGE_INDEX = 'apps/web/src/_pages/ticket-reissue/index.ts';
const PAGE = 'apps/web/src/_pages/ticket-reissue/ui/TicketReissuePage.tsx';
const WALLET_BROWSER = 'apps/web/src/widgets/ticket-wallet/browser.ts';
const DEVICE_KEY_BROWSER = 'apps/web/src/features/wallet-device-key/browser.ts';
const WALLET_CLIENT = 'apps/web/src/widgets/ticket-wallet/ui/WalletClient.tsx';
const WALLET_LIVE = 'apps/web/src/widgets/ticket-wallet/ui/WalletLive.tsx';
const PAGE_HEADERS = 'apps/web/src/_app/security/page-headers.ts';

/** 주석(블록·JSX·줄 주석)을 지운 소스. 주석 속 설명 글자로 단언이 통과하지 않게 한다 */
const withoutComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

test('CIFIX-WB ⑥ F-05-2 재발급 경로 파일과 _pages 조각이 있고 app 경로는 다시 내보내기만 한다', () => {
  for (const path of [APP_PAGE, PAGE_INDEX, PAGE, WALLET_BROWSER, DEVICE_KEY_BROWSER]) {
    assert.ok(exists(path), `${path}가 없다`);
  }
  const appPage = withoutComments(read(APP_PAGE));
  assert.match(appPage, /@\/_pages\/ticket-reissue/, 'app 경로 파일이 _pages/ticket-reissue를 다시 내보내지 않는다');
  assert.match(appPage, /\bas default\b/, 'app 경로 파일이 화면을 default로 내보내지 않는다');
  assert.match(appPage, /\bmetadata\b/);

  const index = withoutComments(read(PAGE_INDEX));
  assert.match(index, /\bTicketReissuePage\b/);
  assert.match(index, /\bmetadata\b/);

  const page = withoutComments(read(PAGE));
  assert.match(page, /\bAppShell\b/, '재발급 화면이 공용 셸을 쓴다');
  assert.match(page, /\bBoothReissueLive\b/, '재발급 화면이 실제 부스 재발급 흐름을 그린다');
  assert.match(page, /from\s+'@\/widgets\/ticket-wallet\/browser'/, '무거운 재발급 부품은 월렛 공개 파일(browser.ts)에서 가져온다');
  assert.match(page, /\bticketId\b/);

  const walletBrowser = withoutComments(read(WALLET_BROWSER));
  assert.match(walletBrowser, /\bBoothReissueLive\b/);
  assert.match(walletBrowser, /\bDeviceQrLazy\b/);

  const deviceKeyBrowser = withoutComments(read(DEVICE_KEY_BROWSER));
  assert.match(deviceKeyBrowser, /\bdeviceKeyRegistrationAvailable\b/);
});

test('CIFIX-WB ⑥ F-05-2 월렛 두 파일은 BoothReissueLive를 정적·동적으로 가져오지 않고 /reissue 링크를 그린다', () => {
  const client = withoutComments(read(WALLET_CLIENT));
  const live = withoutComments(read(WALLET_LIVE));

  // 주석이 아니라 import·dynamic()·JSX 꼴을 본다. 하나라도 남으면 월렛 첫 화면에 Dexie·qrcode가 다시 실린다
  assert.doesNotMatch(client, /\bBoothReissueLive\b/, 'WalletClient가 BoothReissueLive를 아직 가져오거나 그린다');
  assert.doesNotMatch(live, /\bBoothReissueLive\b|\bBoothReissueLazy\b/, 'WalletLive가 BoothReissueLazy를 아직 가져오거나 그린다');
  for (const [name, src] of [
    ['WalletClient', client],
    ['WalletLive', live],
  ]) {
    assert.doesNotMatch(src, /import\s*\(\s*['"][^'"]*BoothReissue/, `${name}에 BoothReissue 동적 import가 남았다`);
  }

  // 생산 빌드는 /my/tickets/{ticketId}/reissue로 링크한다(티켓 ID는 주소 조각이라 인코딩한다)
  assert.match(client, /\/reissue\b/, 'WalletClient가 재발급 경로 링크를 그리지 않는다');
  assert.match(client, /encodeURIComponent\(ticketId\)/, 'WalletClient의 재발급 링크가 티켓 ID를 인코딩하지 않는다');
  assert.match(live, /\/reissue\b/, 'WalletLive가 403 reissue-at-booth 상태의 재발급 경로 링크를 그리지 않는다');

  // 가벼운 공개 파일을 쓴다(배럴 import가 Dexie·qrcode를 다시 끌어오지 않게)
  assert.match(client, /from\s+'@\/features\/wallet-device-key\/browser'/, 'WalletClient가 deviceKeyRegistrationAvailable을 가벼운 browser.ts에서 가져오지 않는다');
  assert.doesNotMatch(client, /from\s+'@\/features\/wallet-device-key'/, 'WalletClient가 wallet-device-key 배럴을 아직 가져온다');
});

test('CIFIX-WB ⑥ F-05-2 보안 경로 표에 재발급 경로가 요청 B·identityForm으로 있고 예산 표가 그 밖 소비자 화면으로 매긴다', () => {
  const headers = read(PAGE_HEADERS);
  const rule = /req\(\s*'\/my\/tickets\/\[ticketId\]\/reissue'\s*,\s*'B'\s*,\s*'web'\s*,\s*\[\s*'identityForm'\s*\]\s*\)/.exec(headers);
  assert.ok(rule, "page-headers.ts에 req('/my/tickets/[ticketId]/reissue', 'B', 'web', ['identityForm'])가 없다");

  const table = routeBudgetTable();
  const by = (pattern) => table.find((r) => r.pattern === pattern);
  assert.equal(by('/my/tickets/[ticketId]/reissue')?.row, ROWS.OTHER, '재발급 경로가 그 밖 소비자 화면으로 매겨지지 않았다');
  assert.equal(by('/my/tickets')?.row, ROWS.WALLET, '월렛 목록 행이 월렛이 아니다');
  assert.equal(by('/my/tickets/[ticketId]')?.row, ROWS.WALLET, '월렛 상세 행이 월렛이 아니다');
});
