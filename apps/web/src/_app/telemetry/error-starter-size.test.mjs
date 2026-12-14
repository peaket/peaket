// F0112L ④ 첫 묶음에 남는 오류 시작 조각의 경계와 크기 — 소비자 웹
// (FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8 '관측 라이브러리의 몫', ADR-0457).
// 정본: 첫 JS에는 시작 조각만 남고(오류 SDK 본체는 첫 그리기 뒤에 받는다) 시작 조각은 0.5kB [가정] 이하다.
// 여기서는 번들러 덩어리 껍데기 없이 묶은 크기를 보므로 계획의 400B [가정]로 본다(껍데기까지의 0.5kB 몫은 예산 검사 F0112L ⑥이 본다).
// 앱이 이미 쓰는 esbuild로 import()를 따로 나눠 묶어, 첫 묶음 쪽 덩어리에 실제로 든 파일을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..', '..');
const STARTER_MAX_BYTES = 400;
/** SDK의 전역 듣기 통합이 사건에 붙이는 이름. 최소화해도 글자로 남는다 */
const SDK_MARK = 'auto.browser.global_handlers';

/** 진입 파일 하나를 import()마다 나눠 묶고, 진입 덩어리와 거기서 정적으로 이어진 덩어리(첫 묶음)만 돌려준다 */
async function firstBundle(entry) {
  const r = await build({
    entryPoints: [entry],
    absWorkingDir: REPO,
    outdir: 'out',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const outputs = r.metafile.outputs;
  const text = new Map(r.outputFiles.map((f) => [resolve(f.path), f.text]));
  const first = new Set();
  const visit = (key) => {
    if (first.has(key)) return;
    first.add(key);
    for (const i of outputs[key].imports) if (i.kind === 'import-statement' && outputs[i.path]) visit(i.path);
  };
  visit(Object.keys(outputs).find((k) => outputs[k].entryPoint && resolve(REPO, outputs[k].entryPoint) === entry));
  const read = (keys) => keys.map((k) => text.get(resolve(REPO, k))).join('\n');
  const files = (keys) => keys.flatMap((k) => Object.entries(outputs[k].inputs).filter(([, i]) => i.bytesInOutput > 0).map(([p]) => p));
  const late = Object.keys(outputs).filter((k) => !first.has(k));
  return { inputs: files([...first]), code: read([...first]), lateInputs: files(late), lateCode: read(late) };
}

test('F0112L ④ 첫 묶음 쪽에는 시작 조각만 있고 SDK·공용 잠금 모듈·서버 공용 패키지·경로 틀이 없다', async () => {
  const b = await firstBundle(join(HERE, 'browser-error-reporting.tsx'));
  assert.ok(b.inputs.includes('packages/telemetry/src/sentry-lazy.ts'), `시작 조각이 없다(첫 묶음 파일 ${b.inputs.length}개)`);
  for (const bad of [/@sentry[/+]/, /packages\/platform\//, /packages\/telemetry\/src\/sentry\.ts$/, /_app\/telemetry\/config\.ts$/]) {
    assert.deepEqual(b.inputs.filter((p) => bad.test(p)), [], `첫 묶음에 들었다: ${bad}`);
  }
  assert.ok(!b.code.includes(SDK_MARK), '첫 묶음에 SDK 표지가 있다');
  // 짝 확인: 늦게 받는 쪽에는 그 넷이 실제로 있다(아무것도 못 찾는 검사가 늘 통과하지 않게)
  for (const there of [/@sentry[/+]/, /packages\/platform\//, /packages\/telemetry\/src\/sentry\.ts$/, /_app\/telemetry\/config\.ts$/]) {
    assert.ok(b.lateInputs.some((p) => there.test(p)), `늦은 덩어리에 없다: ${there}`);
  }
  assert.ok(b.lateCode.includes(SDK_MARK), '늦은 덩어리에 SDK 표지가 없다');
});

test('F0112L ④ 최소화한 시작 조각은 gzip 400B 이하다', async () => {
  const { code } = await firstBundle(join(HERE, 'browser-error-reporting.tsx'));
  const bytes = gzipSync(code, { level: 9 }).length;
  assert.ok(bytes > 0 && bytes <= STARTER_MAX_BYTES, `시작 조각 ${bytes}B > ${STARTER_MAX_BYTES}B`);
});

test('F0112L ④ 빈 조각을 고른 빌드(DSN 없음)에는 시작 조각도 SDK도 없다', async () => {
  const b = await firstBundle(join(HERE, 'browser-error-reporting-absent.tsx'));
  assert.deepEqual(b.inputs.filter((p) => !p.endsWith('browser-error-reporting-absent.tsx')), []);
  assert.deepEqual(b.lateInputs, []);
  assert.doesNotMatch(b.code, /addEventListener|auto\.browser|import\(/);
});
