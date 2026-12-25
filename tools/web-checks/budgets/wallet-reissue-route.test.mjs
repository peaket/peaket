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
/** 표 카드는 첫 화면 뒤에 받는 조각이다(FIX-js-budget-2026-12-25). 월렛 화면은 두 파일을 합쳐 본다 */
const WALLET_CARD = 'apps/web/src/widgets/ticket-wallet/ui/WalletTicketCard.tsx';
const DEVICE_QR = 'apps/web/src/features/wallet-device-key/ui/DeviceQr.tsx';
const PAGE_HEADERS = 'apps/web/src/_app/security/page-headers.ts';

/** 주석(블록·JSX·줄 주석)을 지운 소스. 주석 속 설명 글자로 단언이 통과하지 않게 한다 */
const withoutComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** `name={` 다음의 균형 맞은 중괄호 안 글(JSX 속성 값) */
function attrBody(src, name) {
  const at = src.search(new RegExp(`\\b${name}=\\{`));
  if (at < 0) return undefined;
  let depth = 0;
  const start = src.indexOf('{', at);
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start + 1, i);
  }
  return undefined;
}

/** `if (... === '<marker>') {`의 중괄호 안 글. 조건의 변수 이름(status 등)에 기대지 않는다 */
function branchBody(src, marker) {
  const m = new RegExp(`if\\s*\\([^)]*===\\s*'${marker}'\\s*\\)\\s*\\{`).exec(src);
  if (!m) return undefined;
  let depth = 0;
  const start = m.index + m[0].length - 1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start + 1, i);
  }
  return undefined;
}

/** 링크 글: 조각 안에 있거나, `href={지역 변수}`면 그 변수의 초기화 식까지 따라간다(이름에 기대지 않는다) */
function linkSource(src, piece) {
  if (/\/reissue\b/.test(piece)) return piece;
  for (const href of piece.matchAll(/\bhref\s*=\s*\{([^}]*)\}/g)) {
    for (const id of href[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      const def = new RegExp(`(?:const|let|var)\\s+${id[1]}\\s*=\\s*([^;]+);`).exec(src);
      if (def && /\/reissue\b/.test(def[1])) return def[1];
    }
  }
  return undefined;
}

/** 조각 안 `href={한 이름}`의 이름. 아니면 undefined */
function linkVariable(piece) {
  const m = /\bhref\s*=\s*\{\s*([A-Za-z_$][\w$]*)\s*\}/.exec(piece);
  return m?.[1];
}

/** `if (!deviceKeyRegistrationAvailable()) { … }`의 시작·중괄호 안 글·끝 위치 */
function deviceKeyPreviewBlock(src) {
  const m = /if\s*\(\s*!\s*deviceKeyRegistrationAvailable\s*\(\s*\)\s*\)\s*\{/.exec(src);
  if (!m) return undefined;
  let depth = 0;
  const start = m.index + m[0].length - 1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return { start: m.index, body: src.slice(start + 1, i), end: i + 1 };
  }
  return undefined;
}

/** `return` 문 하나(괄호·중괄호·대괄호 깊이 0의 `;`까지). 다음 return 문의 링크를 섞지 않는다 */
function returnStatementAt(src, at) {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') {
      if (depth === 0) return src.slice(at, i);
      depth--;
    } else if (c === ';' && depth === 0) return src.slice(at, i + 1);
  }
  return src.slice(at);
}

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
  const live = withoutComments(`${read(WALLET_LIVE)}\n${read(WALLET_CARD)}`);

  // 주석이 아니라 import·dynamic()·JSX 꼴을 본다. 하나라도 남으면 월렛 첫 화면에 Dexie·qrcode가 다시 실린다
  assert.doesNotMatch(client, /\bBoothReissueLive\b/, 'WalletClient가 BoothReissueLive를 아직 가져오거나 그린다');
  assert.doesNotMatch(live, /\bBoothReissueLive\b|\bBoothReissueLazy\b/, 'WalletLive가 BoothReissueLazy를 아직 가져오거나 그린다');
  for (const [name, src] of [
    ['WalletClient', client],
    ['WalletLive', live],
  ]) {
    assert.doesNotMatch(src, /import\s*\(\s*['"][^'"]*BoothReissue/, `${name}에 BoothReissue 동적 import가 남았다`);
  }

  // 생산 빌드는 /my/tickets/{ticketId}/reissue로 링크한다(티켓 ID는 주소 조각이라 인코딩한다).
  // 미리보기(기기 키 등록 불가) 분기 안에 링크가 있으면 안 되고, 그 분기 뒤 생산 return에 있어야 한다
  const preview = deviceKeyPreviewBlock(client);
  assert.notEqual(preview, undefined, 'WalletClient에 !deviceKeyRegistrationAvailable() 분기가 없다');
  assert.doesNotMatch(preview.body, /\/reissue\b/, 'WalletClient의 미리보기(기기 키 등록 불가) 분기가 재발급 링크를 그린다');
  assert.doesNotMatch(client.slice(0, preview.start), /\/reissue\b/, 'WalletClient가 기기 키 등록 분기 전에 재발급 링크를 그린다(무조건 링크)');
  const production = client.slice(preview.end);
  const returnAt = production.search(/\breturn\b/);
  assert.ok(returnAt >= 0, 'WalletClient의 미리보기 분기 뒤에 생산 return이 없다');
  const productionReturn = returnStatementAt(production, returnAt);
  const productionLink = linkSource(client, productionReturn);
  assert.notEqual(productionLink, undefined, 'WalletClient의 생산 return이 재발급 링크를 그리지 않는다');
  assert.match(productionLink, /\/reissue\b/, 'WalletClient의 재발급 링크가 재발급 경로가 아니다');
  assert.match(productionLink, /encodeURIComponent\s*\(/, 'WalletClient의 재발급 링크가 티켓 ID를 인코딩하지 않는다');

  // 403 reissue-at-booth 분기(DeviceQr)가 boothReissue 자리를 그리고, WalletLive가 그 자리에 /reissue 링크를 넣는다.
  // 링크가 403 분기 밖(무조건)에 있지 않은지 소스 구조로 본다. 링크 지역 변수 이름(reissueHref 등)에 기대지 않는다
  const deviceQr = withoutComments(read(DEVICE_QR));
  const branch = branchBody(deviceQr, 'reissue-at-booth');
  assert.notEqual(branch, undefined, "DeviceQr에 403 'reissue-at-booth' 분기가 없다");
  assert.match(branch, /\bboothReissue\b/, 'DeviceQr의 403 reissue-at-booth 분기가 boothReissue 자리를 그리지 않는다');
  assert.match(branch, /\{boothReissue\}/, 'DeviceQr의 403 reissue-at-booth 분기가 {boothReissue}를 그리지 않는다');
  assert.doesNotMatch(deviceQr.replace(branch, ''), /\{boothReissue\}/, 'DeviceQr가 403 분기 밖에서도 {boothReissue}를 그린다');
  assert.equal((deviceQr.match(/\{boothReissue\}/g) ?? []).length, 1, 'DeviceQr가 403 분기 밖에서도 boothReissue를 그린다');
  const slot = attrBody(live, 'boothReissue');
  assert.notEqual(slot, undefined, 'WalletLive가 DeviceQr의 boothReissue 자리에 재발급 링크를 넣지 않는다');
  const slotLink = linkSource(live, slot);
  assert.notEqual(slotLink, undefined, 'WalletLive의 boothReissue 자리에 재발급 경로 링크가 없다');
  assert.match(slotLink, /\/reissue\b/, 'WalletLive의 재발급 링크가 재발급 경로가 아니다');
  assert.match(slotLink, /encodeURIComponent\s*\(/, 'WalletLive의 재발급 링크가 티켓 ID를 인코딩하지 않는다');
  // 링크를 변수로 빼면 그 변수를 boothReissue 밖에서 또 그리지 않는지, 바로 그리면 403 분기 밖에 같은 링크가 또 없는지 본다
  const slotVar = linkVariable(slot);
  if (slotVar) {
    const escaped = slotVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hrefUses = [...live.matchAll(new RegExp(`\\bhref\\s*=\\s*\\{\\s*${escaped}\\s*\\}`, 'g'))];
    assert.equal(hrefUses.length, 1, `WalletLive가 boothReissue 밖에서도 ${slotVar} 링크를 그린다`);
    const def = new RegExp(`(?:const|let|var)\\s+${escaped}\\s*=\\s*([^;]+);`).exec(live);
    assert.ok(def, `WalletLive의 ${slotVar} 정의를 찾지 못했다`);
    assert.match(def[1], /\/reissue\b/, `WalletLive의 ${slotVar}가 재발급 경로가 아니다`);
    assert.doesNotMatch(live.replace(slot, '').replace(def[1], ''), /\/reissue\b/, 'WalletLive가 403 분기 밖에서도 /reissue 링크를 그린다(무조건 링크)');
  } else {
    assert.doesNotMatch(live.replace(slot, ''), /\/reissue\b/, 'WalletLive가 403 분기 밖에서도 /reissue 링크를 그린다(무조건 링크)');
  }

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
