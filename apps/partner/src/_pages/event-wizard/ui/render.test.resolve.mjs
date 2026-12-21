// node --test에서 위저드 화면(.tsx)을 서버 그리기로 읽는 가져오기 갈고리(시험 전용). 시험이 module.register로 건다.
// - 저장소 안 .ts·.tsx(node_modules 밖)는 @peaket/config가 이미 쓰는 typescript로 JSX·타입을 바꿔 읽는다(새 의존성을 더하지 않는다)
// - 경로 별칭 @/ → apps/partner/src/, 확장자 없는 상대 가져오기는 .ts·.tsx로, 확장자 없는 next 하위 경로는 .js로 푼다
// 이름이 *.test.mjs로 끝나지 않아 node --test가 시험 파일로 돌리지 않는다.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../../../', import.meta.url);
const ROOT = new URL('../../../../../../', import.meta.url);
const ts = createRequire(fileURLToPath(new URL('packages/config/package.json', ROOT)))('typescript');

function firstExisting(base) {
  for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    if (ext === '' && !/\.[a-z]+$/i.test(base)) continue;
    const u = new URL(base + ext);
    if (existsSync(fileURLToPath(u))) return u.href;
  }
  return undefined;
}

export async function resolve(spec, ctx, next) {
  if (spec.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,export default {}' };
  if (/^next\/[a-z-]+$/.test(spec)) return next(`${spec}.js`, ctx);
  const base = spec.startsWith('@/') ? new URL(spec.slice(2), SRC).href : spec.startsWith('.') && ctx.parentURL?.startsWith('file:') ? new URL(spec, ctx.parentURL).href : undefined;
  const hit = base && !base.includes('/node_modules/') ? firstExisting(base) : undefined;
  return next(hit ?? spec, ctx);
}

export async function load(url, ctx, next) {
  if (!url.startsWith(ROOT.href) || url.includes('/node_modules/') || !/\.tsx?$/.test(url)) return next(url, ctx);
  const fileName = fileURLToPath(url);
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, verbatimModuleSyntax: false },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}
