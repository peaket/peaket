// F-03-7-close T29: 관제 콘솔 데모 빌드 값(C-T60 화면 몫, OPS-400 '데모 자기 점검'의 T1, 시험 먼저 ADR-0372).
// 정본: docs/features/control-tower.md §9 '접속기록 점검'(시연 데이터에서만 본인 이상 건을 '자기 점검(시연)'으로 종결, 운영·스테이징은 403),
// ADR-0162 결정 2, docs/devops.md §4.3(데모 환경 표시와 같은 설정값). 이름은 계획 docs/review/plans/F-03-7-close.md §4.4 '구현이 새로 만드는 데모 빌드 값':
// 빌드 환경 값 PEAKET_CONSOLE_DEMO가 정확히 '1'일 때만 webpack DefinePlugin 정의 __CONSOLE_DEMO__가 참이고, shared/lib/demo-build.ts의 isDemoBuild()는
// 그 정의가 불 true일 때만 참이다(정의가 없거나 글자·숫자면 거짓). 법정 조치 화면은 데모 값을 이 함수 하나에서만 받는다.
// 구현 전 트리에는 demo-build.ts가 없어 ①②가 가져오기부터 실패하고, webpack 정의가 없어 ③이, 화면의 고정 값(const demo = false) 때문에 ④가 실패한다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../api/live/live.test.resolve.mjs', import.meta.url);

const load = () => import('./demo-build.ts');
const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** 시험이 넣은 빌드 값 전역을 시험이 끝나면 지운다(다른 시험에 새지 않게) */
function withDemoGlobal(t, value) {
  const had = Object.hasOwn(globalThis, '__CONSOLE_DEMO__');
  const before = globalThis.__CONSOLE_DEMO__;
  if (value === undefined) delete globalThis.__CONSOLE_DEMO__;
  else globalThis.__CONSOLE_DEMO__ = value;
  t.after(() => {
    if (had) globalThis.__CONSOLE_DEMO__ = before;
    else delete globalThis.__CONSOLE_DEMO__;
  });
}

test('F-03-7 T29 ① C-T60 데모 빌드 값이 없으면 꺼짐이고, 불 true가 아닌 값(글자 1·true, 숫자 1)도 꺼짐이다', async (t) => {
  const { isDemoBuild } = await load();
  withDemoGlobal(t, undefined);
  assert.equal(Object.hasOwn(globalThis, '__CONSOLE_DEMO__'), false, '시험 전제: 정의가 없는 상태');
  assert.equal(isDemoBuild(), false, '정의가 없는데 데모 빌드로 읽었다');
  for (const v of ['1', 'true', 1, 'TRUE', null, false]) {
    globalThis.__CONSOLE_DEMO__ = v;
    assert.equal(isDemoBuild(), false, `__CONSOLE_DEMO__=${JSON.stringify(v)}을 데모 빌드로 읽었다`);
  }
});

test('F-03-7 T29 ② C-T60 데모 빌드 값이 불 true이면 참이다(같은 모듈에서 값이 바뀌면 그 값을 읽는다)', async (t) => {
  const { isDemoBuild } = await load();
  withDemoGlobal(t, true);
  assert.equal(isDemoBuild(), true);
  // 양성 대조와 짝: 같은 모듈에서 값을 거두면 다시 꺼짐이다(가져올 때 한 번 읽어 굳히지 않는다)
  globalThis.__CONSOLE_DEMO__ = false;
  assert.equal(isDemoBuild(), false);
});

// ③ 운영 빌드 설정을 실제로 불러 DefinePlugin 정의를 읽는다(빌드는 돌리지 않는다). 원격 판 값은 git을 부르지 않게 고정 값으로 준다.
const ENV_KEYS = ['PEAKET_CONSOLE_DEMO', 'PEAKET_REMOTE_SHA', 'PEAKET_CONSOLE_BUILD', 'PEAKET_POC'];

async function demoDefinitionWith(demoEnv) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.PEAKET_REMOTE_SHA = '0123456789ab';
    if (demoEnv !== undefined) process.env.PEAKET_CONSOLE_DEMO = demoEnv;
    const { default: config } = await import('../../../webpack.config.mjs');
    const built = config({}, { mode: 'production' });
    const configs = Array.isArray(built) ? built : [built];
    const host = configs.find((c) => c.name === 'host');
    assert.ok(host, '호스트 빌드 설정(name host)이 없다');
    const defines = host.plugins.filter((p) => p && p.constructor && p.constructor.name === 'DefinePlugin' && p.definitions);
    assert.equal(defines.length, 1, '호스트 DefinePlugin이 하나가 아니다');
    const defs = defines[0].definitions;
    assert.ok(Object.hasOwn(defs, '__CONSOLE_DEMO__'), `PEAKET_CONSOLE_DEMO=${JSON.stringify(demoEnv)}에서 __CONSOLE_DEMO__ 정의가 없다(코드가 읽을 이름이 빌드에 없다)`);
    // DefinePlugin 값은 코드 글(JSON.stringify(true) → 'true')이거나 불 값이다. 둘 다 글로 바꿔 견준다
    return String(defs.__CONSOLE_DEMO__);
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test('F-03-7 T29 ③ C-T60 webpack 운영 빌드의 __CONSOLE_DEMO__는 PEAKET_CONSOLE_DEMO=1일 때만 참이고, 없거나 0·true·빈 값이면 거짓이다', async () => {
  assert.equal(await demoDefinitionWith('1'), 'true', 'PEAKET_CONSOLE_DEMO=1인데 데모 빌드가 아니다');
  for (const v of [undefined, '0', 'true', '', 'yes']) {
    assert.equal(await demoDefinitionWith(v), 'false', `PEAKET_CONSOLE_DEMO=${JSON.stringify(v)}인데 데모 빌드로 묶었다(운영 빌드 기본은 꺼짐)`);
  }
});

test('F-03-7 T29 ④ C-T60 법정 조치 화면은 데모 값을 고정하지 않고 isDemoBuild()에서 받아 접속기록 패널의 demo로 넘긴다', () => {
  const page = READ('../../pages/compliance/ui/ConnectedPage.tsx');
  // 원본 글 전체가 실패 글에 쏟아지지 않게 참·거짓으로 견준다
  const fixed = /const\s+demo\s*=\s*(false|true)\b/.exec(page)?.[0];
  assert.equal(fixed, undefined, `데모 값을 고정했다(${fixed})`);
  const imported = /import\s*\{[^}]*\bisDemoBuild\b[^}]*\}\s*from\s*'(@\/shared\/lib\/demo-build|(\.\.\/)+shared\/lib\/demo-build)'/.test(page);
  assert.equal(imported, true, 'isDemoBuild를 shared/lib/demo-build에서 가져오지 않는다');
  // 접속기록 패널 JSX의 demo 값: isDemoBuild()를 바로 넘기거나, isDemoBuild()로 만든 이름을 넘긴다
  const panel = /<AccessReviewPanel\b[\s\S]*?\/>/.exec(page)?.[0] ?? '';
  assert.ok(panel !== '', 'AccessReviewPanel을 그리지 않는다');
  const demoProp = /\bdemo=\{([^}]*)\}/.exec(panel)?.[1]?.trim() ?? '';
  assert.ok(demoProp !== '', '접속기록 패널에 demo를 넘기지 않는다');
  const direct = demoProp === 'isDemoBuild()';
  const named = /^[A-Za-z_$][\w$]*$/.test(demoProp) && new RegExp(`(?:const|let)\\s+${demoProp}\\s*=\\s*[^;\\n]*\\bisDemoBuild\\(\\)`).test(page);
  assert.equal(direct || named, true, `접속기록 패널의 demo={${demoProp}}가 isDemoBuild()에서 오지 않는다`);
});
