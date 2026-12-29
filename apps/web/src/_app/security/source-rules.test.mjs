// 화면 앱 다섯과 화면 패키지 원본의 보안 꼴을 한 번에 훑는다(docs/security/asvs/frontend.md). 실행: pnpm --filter @peaket/web test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const ROOT = new URL('../../../../../', import.meta.url);
const ROOTS = ['apps/web/app/', 'apps/web/src/', 'apps/web/queue-room/src/', 'apps/partner/app/', 'apps/partner/src/', 'apps/console-host/src/', 'apps/scanner/src/', 'apps/forensics/src/', 'packages/ds/src/', 'packages/seatmap/src/', 'packages/telemetry/src/', 'packages/api-client/src/'];

function sources(dir) {
  return readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return ['node_modules', 'test', 'gen', 'mocks'].includes(e.name) ? [] : sources(`${dir}${e.name}/`);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec|stories)\./.test(e.name) ? [`${dir}${e.name}`] : [];
  });
}
/** 주석을 뺀 글. 문자열 속 `https://`는 앞이 `:`라 남는다 */
const code = (path) => readFileSync(new URL(path, ROOT), 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const FILES = ROOTS.flatMap(sources).map((path) => ({ path, text: code(path) }));
const linesWith = (re) => FILES.flatMap(({ path, text }) => text.split('\n').filter((l) => re.test(l)).map((l) => ({ path, line: l.trim() })));

test('화면 원본을 실제로 훑었다(0개를 훑고 통과하지 않게)', () => {
  for (const r of ROOTS) assert.ok(FILES.some((f) => f.path.startsWith(r)), `${r}에서 파일을 찾지 못했다`);
});

test('[ASVS v5.0.0-3.5.6] JSONP를 쓰지 않는다: 스크립트를 만드는 파일은 정해진 외부 SDK와 원격 적재뿐이고, 콜백 이름을 주소에 싣는 곳이 없다', () => {
  assert.deepEqual([...new Set(linesWith(/createElement\(\s*['"]script['"]/).map((x) => x.path))].sort(), [
    'apps/console-host/src/features/human-check/turnstile.ts',
    'apps/console-host/src/shared/lib/remotes/load-remote.ts',
    'apps/partner/src/features/human-check/turnstile.ts',
    'apps/partner/src/shared/lib/kakao-postcode.ts',
    'apps/web/src/_pages/event-detail/ui/VenueMap.tsx',
    'apps/web/src/features/copy-share/kakao.ts',
    'apps/web/src/features/human-check/load.ts',
    'apps/web/src/shared/lib/kakao-postcode.ts',
  ]);
  assert.deepEqual(linesWith(/[?&](?:callback|jsonp)=/i), []);
});

test('[ASVS v5.0.0-4.4.1] 화면은 암호화하지 않은 WebSocket 주소를 적지 않는다(ws는 http 원본의 로컬 주소를 바꿀 때만 나온다)', () => {
  assert.deepEqual(linesWith(/['"`]ws:\/\//), []);
});

test('[ASVS v5.0.0-11.5.1] 추측되면 안 되는 값을 Math.random으로 만들지 않는다: 남은 자리는 다시 시도 간격 흩기와 화면 안 부품 ID뿐이다', () => {
  const jitter = /random\s*(?::|=|\?\?)|\*\s*\(1 \+ |0\.2|\(random:/;
  // 폴더를 훑는 차례는 운영체제마다 달라 이름 차례로 견준다
  const others = linesWith(/Math\.random/).filter((x) => !jitter.test(x.line)).map((x) => x.path).sort();
  assert.deepEqual(others, ['apps/partner/src/_pages/sales-live/model/live-poll.ts', 'apps/partner/src/widgets/seatmap-editor/model/store.ts', 'packages/api-client/src/query/client.ts'], '좌석맵 편집기의 화면 안 임시 부품 ID와 탭마다 주기로 묻는 때를 흩는 값(pollEvery, 판매 현황의 집계 시각 뒤)만 남는다');
});

test('[ASVS v5.0.0-1.2.9] 값을 넣어 만드는 정규식은 정적인 틀이나 이스케이프한 값만 쓴다', () => {
  const made = [...new Set(linesWith(/new RegExp\(\s*`[^`]*\$\{/).map((x) => x.path))].sort();
  // 새 자리가 생기면 넣는 값이 사용자 입력인지 보고, 이스케이프한 뒤 여기에 더한다
  assert.deepEqual(made, [
    'apps/partner/src/_pages/partner-settings/model/use-payout-change.ts',
    'apps/partner/src/features/rich-text/paste.ts',
    'apps/web/src/_app/layouts/document-locale.tsx',
    'apps/web/src/_app/security/page-headers.ts',
    'apps/web/src/shared/i18n/locale-routes.ts',
    'apps/web/src/shared/i18n/phrase.ts',
    'packages/api-client/src/orval-fetch.ts',
  ]);
});
