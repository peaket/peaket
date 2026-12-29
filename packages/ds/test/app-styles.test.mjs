// 앱마다 자기 셸의 CSS만 싣는다(styles/web·partner·console·scanner.css, docs/frontend.md §5.8 첫 화면 CSS 예산).
// 나눈 클래스를 싣지 않은 앱이 쓰면 화면이 조용히 깨지므로, 앱과 그 앱이 가져오는 ds 부품의 원문에서 찾는다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const PARTS = ['web', 'partner', 'console', 'scanner'];
const APPS = {
  web: ['apps/web/src/_app/styles/globals.css', ['apps/web/src', 'apps/web/app']],
  partner: ['apps/partner/src/_app/styles/globals.css', ['apps/partner/src', 'apps/partner/app']],
  console: ['apps/console-host/src/app/styles.css', ['apps/console-host/src', 'apps/widgets/queue/src', 'apps/widgets/purchase/src']],
  forensics: ['apps/forensics/src/app/styles.css', ['apps/forensics/src']],
  scanner: ['apps/scanner/src/app/styles/global.css', ['apps/scanner/src']],
};
/** 나눈 규칙이 걸리는 바깥 클래스(`.scan-result .reason`이면 scan-result만. 안쪽 이름만 쓰는 것은 상관없다) */
const classesOf = (part) =>
  new Set(
    [...read(`packages/ds/src/styles/kit-${part}.css`).replace(/url\("[^"]*"\)|\/\*[\s\S]*?\*\//g, ' ').matchAll(/([^{}]+)\{/g)]
      .flatMap((m) => m[1].split(','))
      .flatMap((sel) => (/^\s*(?:[a-z]+)?((?:\.[a-zA-Z][\w-]*)+)/.exec(sel)?.[1] ?? '').split('.').filter(Boolean)),
  );
/** 공용 kit·ds에도 규칙이 있는 이름(.btn·.badge 등)은 나눈 것이 아니다 */
const shared = new Set([...`${read('packages/ds/src/styles/kit.css')}${read('packages/ds/src/styles/ds.css')}`.replace(/url\("[^"]*"\)|\/\*[\s\S]*?\*\//g, ' ').matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]).filter((c) => !/^(wh|ps|cs|ss)(-|$)/.test(c)));
const sources = (dir) =>
  readdirSync(join(root, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    if (statSync(join(root, p)).isDirectory()) return n === 'node_modules' ? [] : sources(p);
    return /\.tsx?$/.test(n) && !/\.(?:test|stories)\./.test(n) ? [p] : [];
  });

test('index.css는 나눈 넷을 모두, 앱 판은 자기 몫 하나를 kit 뒤·ds 앞에 싣는다', () => {
  const imports = (f) => [...read(`packages/ds/src/styles/${f}.css`).matchAll(/^@import "([^"]+)";/gm)].map((m) => m[1]);
  const all = imports('index');
  assert.deepEqual(all.slice(-8), ['./kit.css', ...PARTS.map((p) => `./kit-${p}.css`), './kit-otp.css', './booking-bar.css', './ds.css']);
  // 예매 줄은 소비자 웹에만 있다(ADR-0635). 인증번호 칸은 파트너와 관제만 쓴다(CMP-007)
  const extra = { web: ['./booking-bar.css'], partner: ['./kit-otp.css'], console: ['./kit-otp.css'], scanner: [] };
  for (const p of PARTS) assert.deepEqual(imports(p), [...all.slice(0, -7), `./kit-${p}.css`, ...extra[p], './ds.css'], p);
});

test('앱은 싣지 않은 몫의 클래스를 쓰지 않는다(가져온 ds 부품까지)', () => {
  let looked = 0;
  for (const [p, some] of Object.entries({ web: ['wh', 'prov', 'btn-kakao'], partner: ['ps', 'ps-top'], console: ['cs', 'cs-nav'], scanner: ['ss', 'scan-result', 'viewfinder'] }))
    for (const c of some) assert.ok(classesOf(p).has(c), `${p} 몫에 ${c}가 없다`);
  for (const [app, [css, dirs]] of Object.entries(APPS)) {
    const mine = /@import "@peaket\/ds\/(\w+)\.css"/.exec(read(css))?.[1];
    assert.ok(PARTS.includes(mine), `${app}이 싣는 판`);
    const files = dirs.flatMap(sources);
    const parts = new Set(files.flatMap((f) => [...read(f).matchAll(/from ['"]@peaket\/ds\/([A-Z]\w+)['"]/g)].map((m) => m[1])));
    const text = [...files, ...[...parts].flatMap((c) => sources(`packages/ds/src/components/${c}`))].map(read);
    looked += files.length;
    const own = classesOf(mine);
    // ds Button은 소셜 변형(variant kakao·naver·google)일 때만 prov 그림을 그린다. 웹 몫을 싣지 않은 앱은 그 변형을 쓰지 않는다
    if (mine !== 'web') {
      const social = files.filter((f) => /variant=(?:\{?["'`])(?:kakao|naver|google)\b/.test(read(f)) || /@peaket\/ds\/(?:AccountLinkPrompt|MergeSummary)['"]/.test(read(f)));
      assert.deepEqual(social, [], `${app}이 소셜 버튼을 쓴다(kit-web.css가 필요하다)`);
      own.add('prov');
    }
    for (const p of PARTS.filter((x) => x !== mine)) {
      const missing = [...classesOf(p)].filter((c) => !own.has(c) && !shared.has(c)).filter((c) => text.some((t) => new RegExp(`(?:class(?:Name)?=|cx\\()[^\\n]*["'\\s\`]${c}["'\\s\`]`).test(t)));
      assert.deepEqual(missing, [], `${app}이 ${p} 몫의 클래스를 쓴다`);
    }
  }
  assert.ok(looked > 300, `원문을 ${looked}개만 봤다`);
});

test('인증번호 칸의 스타일을 싣지 않은 앱은 그 부품을 쓰지 않는다(CMP-007)', () => {
  const users = [];
  for (const [app, [css, dirs]] of Object.entries(APPS)) {
    const hasStyles = ['partner', 'console'].includes(/@import "@peaket\/ds\/(\w+)\.css"/.exec(read(css))?.[1]);
    const uses = dirs.flatMap(sources).some((f) => /@peaket\/ds\/OTPField['"]|\botp-slot/.test(read(f)));
    if (uses) users.push(app);
    assert.ok(hasStyles || !uses, `${app}이 인증번호 칸을 쓴다(그 앱의 판에 kit-otp.css가 필요하다)`);
  }
  assert.ok(users.length >= 2, `쓰는 앱을 ${users.length}개만 찾았다`);
});
