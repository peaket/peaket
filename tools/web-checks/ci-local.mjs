// CI 웹 작업(.github/workflows/ci-web.yml)의 빌드와 브라우저 검사를 PC 한 대에서 차례로 돌린다(Chromium만, 작업자 하나).
// 화면을 많이 바꾼 가지를 합치거나 푸시하기 전에 쓴다. 다른 두 엔진, 컨테이너가 필요한 시각 회귀(FE-T40)는 CI에 맡긴다.
// 실행: node ci-local.mjs                 (빌드부터 모두)
//       node ci-local.mjs reflow csp      (빌드는 두고 그 검사만. build-apps처럼 적으면 그 빌드만)
//       node ci-local.mjs --build         (빌드만)
//       node ci-local.mjs --list          (이름만)
// 앞서 필요한 것: 뿌리와 이 폴더, tools/storybook에서 pnpm install --frozen-lockfile. 기록은 reports/ci-local/<이름>.log에 남는다.
// 값이 PC의 형편을 타는 것(seats의 지연 p99, lighthouse)은 실패해도 바탕 가지와 번갈아 재서 가른다.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const LOGS = path.join(HERE, 'reports/ci-local');

/** 이름 → [폴더, 명령]. 차례가 중요하다: rich-text·storybook은 seed-css 빌드와 다른 산출물 폴더를 쓴다 */
export const BUILDS = {
  apps: [HERE, 'node seed-css/build.mjs'],
  'error-sdk': [HERE, 'node budgets/build-error-sdk.mjs'],
  'console-host': [ROOT, 'pnpm --filter @peaket/console-host build'],
  'rich-text': [HERE, 'node rich-text/build.mjs'],
  'queue-room': [HERE, 'node queue-room/build.mjs'],
  // 위는 화면 검사용이고, 이것은 크기·예산 검사가 읽는 운영 빌드(dist)다
  'queue-room-dist': [ROOT, 'pnpm --filter @peaket/queue-room build'],
  'seatmap-demo': [ROOT, 'pnpm --filter @peaket/seatmap demo:build'],
  storybook: [path.join(ROOT, 'tools/storybook'), 'pnpm run build'],
};

const pw = (config, rest = '') => [HERE, `npx playwright test -c playwright.${config}.config.mjs --workers=1 ${rest}`.trim()];
export const CHECKS = {
  unit: [HERE, 'pnpm test'],
  'ds-unit': [ROOT, 'pnpm --filter @peaket/ds test'],
  'queue-room-size': [ROOT, 'pnpm --filter @peaket/queue-room size'],
  'web-build-test': [ROOT, 'pnpm --filter @peaket/web test:build'],
  boot: [HERE, 'node --test "boot/*.test.mjs"'],
  'seed-css': pw('layers', '--project=css --project=layers-chromium'),
  budgets: pw('budgets', ['js', 'isr', 'seo', 'search-quality', 'chunks', 'worker', 'error-sdk'].map((p) => `--project=${p}`).join(' ')),
  csp: pw('csp', '--project=chromium'),
  reflow: pw('reflow', '--project="chromium-*"'),
  'console-csp': pw('console-csp'),
  'console-remotes': pw('console-remotes', '--project=chromium'),
  'rich-text': pw('rich-text', '--project="chromium*"'),
  ds: pw('ds', '--project="chromium*"'),
  'queue-room': pw('queue-room', '--project="chromium*"'),
  'scanner-enroll': pw('scanner-enroll', '--project="chromium*"'),
  'scanner-scan': pw('scanner-scan', '--project="chromium*"'),
  'scanner-t1': pw('scanner-t1'),
  purchase: pw('purchase', '--project=chromium'),
  'seatmap-pkg': pw('seatmap-pkg', '--project=chromium'),
  seats: pw('seats'),
  // 화면 여덟을 다섯 번씩 재어 15분 안팎 걸린다
  lighthouse: pw('budgets', '--project=lighthouse'),
};

function run(name, [cwd, command]) {
  const from = Date.now();
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', maxBuffer: 1e9 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  writeFileSync(path.join(LOGS, `${name}.log`), out);
  const tally = (out.match(/^\s*(?:ℹ (?:pass|fail) \d+|\d+ (?:passed|failed|flaky|skipped|did not run)\b.*)$/gm) ?? []).map((x) => x.trim()).join(' · ');
  console.log(`${r.status === 0 ? '통과' : '실패'} | ${name} | ${Math.round((Date.now() - from) / 1000)}초 | ${tally}`);
  return r.status === 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const names = args.filter((a) => !a.startsWith('--'));
  if (args.includes('--list')) {
    console.log(`빌드: ${Object.keys(BUILDS).join(' ')}\n검사: ${Object.keys(CHECKS).join(' ')}`);
  } else {
    const steps = { ...CHECKS, ...Object.fromEntries(Object.entries(BUILDS).map(([n, b]) => [`build-${n}`, b])) };
    const unknown = names.filter((n) => !(n in steps));
    if (unknown.length) throw new Error(`없는 검사: ${unknown.join(', ')}(node ci-local.mjs --list)`);
    mkdirSync(LOGS, { recursive: true });
    let ok = true;
    // 빌드가 하나라도 실패하면 낡은 산출물을 재게 되므로 멈춘다
    if (names.length === 0) for (const [n, b] of Object.entries(BUILDS)) if (!run(`build-${n}`, b)) process.exit(1);
    if (!args.includes('--build')) for (const n of names.length ? names : Object.keys(CHECKS)) ok = run(n, steps[n]) && ok;
    process.exitCode = ok ? 0 : 1;
  }
}
