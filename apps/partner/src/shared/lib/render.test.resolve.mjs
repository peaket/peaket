// 화면을 실제로 부르는 시험의 가져오기 갈고리(시험 전용). render.test.harness.mjs가 module.register로 건다.
// - 저장소 안 .ts·.tsx는 @peaket/config가 이미 쓰는 typescript로 타입·JSX를 바꿔 읽는다(새 의존성을 더하지 않는다).
// - 경로 별칭 @/는 apps/partner/src/이고, 확장자 없는 상대 가져오기는 .ts·.tsx·index로 푼다.
// - 파트너 앱 원본에는 ?v=번호를 물려준다. 화면을 열 때마다 새 문서처럼 모듈 상태가 처음부터라, 값을 모듈에 두든 문맥에 두든 시험이 섞이지 않는다.
// - next/*는 브라우저·라우터 경계라 작은 대역으로 바꾼다(주소는 globalThis.testNext가 준다).
// 이름이 *.test.mjs로 끝나지 않아 node --test가 시험 파일로 돌리지 않는다.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../../', import.meta.url).href;
const ROOT = new URL('../../../../../', import.meta.url).href;
const ts = createRequire(fileURLToPath(new URL('packages/config/package.json', ROOT)))('typescript');
const compiled = new Map();

const NEXT = {
  'next/navigation': `
    const n = () => globalThis.testNext;
    export const usePathname = () => n().pathname;
    export const useSearchParams = () => new URLSearchParams(n().search);
    export const useParams = () => n().params ?? {};
    export const useRouter = () => n().router;
    export const notFound = () => { throw new Error('notFound()를 불렀다'); };
    export const redirect = (to) => { throw new Error('redirect(' + to + ')를 불렀다'); };`,
  'next/link': `
    import { createElement } from 'react';
    // 문서를 새로 열지 않고 옮기는 링크다. 보통 <a>와 가릴 수 있게 표시를 단다
    export default function Link({ prefetch, replace, scroll, ...props }) { return createElement('a', { ...props, 'data-next-link': '' }); }`,
  'next/headers': `
    export const headers = async () => new Headers({ 'x-nonce': globalThis.testNext.nonce });`,
  'next/script': `
    import { useEffect } from 'react';
    export default function Script({ src, nonce, onLoad, onReady, onError }) {
      useEffect(() => {
        const el = Object.assign(document.createElement('script'), { src, nonce });
        el.addEventListener('load', () => { onLoad?.(); onReady?.(); });
        el.addEventListener('error', (e) => onError?.(e));
        document.head.append(el);
      }, []);
      return null;
    }`,
  'next/dynamic': `
    import { createElement, useEffect, useState } from 'react';
    export default function dynamic(load) {
      return function Dynamic(props) {
        const [Part, setPart] = useState(null);
        useEffect(() => { void Promise.resolve(load()).then((m) => setPart(() => m.default ?? m)); }, []);
        return Part ? createElement(Part, props) : null;
      };
    }`,
};
/** 대역이 가져오는 react를 풀 기준 자리 */
const REACT_PARENT = new URL('render.test.resolve.mjs', import.meta.url).href;

function firstExisting(base) {
  for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    if (ext === '' && !/\.[a-z]+$/i.test(base)) continue;
    if (existsSync(fileURLToPath(base + ext))) return base + ext;
  }
  return undefined;
}

export async function resolve(spec, ctx, next) {
  if (spec in NEXT) return { shortCircuit: true, format: 'module', url: `test:${spec}` };
  if (ctx.parentURL?.startsWith('test:')) return next(spec, { ...ctx, parentURL: REACT_PARENT });
  if (spec.endsWith('.css')) return { shortCircuit: true, format: 'module', url: 'data:text/javascript,export default {}' };
  const parent = ctx.parentURL?.startsWith('file:') ? ctx.parentURL : undefined;
  const version = (/\?v=\d+$/.exec(parent ?? '') ?? /\?v=\d+$/.exec(spec))?.[0] ?? '';
  const base = spec.startsWith('@/') ? SRC + spec.slice(2) : spec.startsWith('.') && parent ? new URL(spec, parent).href : undefined;
  const hit = base && !base.includes('/node_modules/') ? firstExisting(base) : undefined;
  if (!hit) return next(spec, ctx);
  return next(hit.startsWith(SRC) ? hit + version : hit, ctx);
}

export async function load(url, ctx, next) {
  if (url.startsWith('test:')) return { shortCircuit: true, format: 'module', source: NEXT[url.slice(5)] };
  const file = url.replace(/\?v=\d+$/, '');
  if (!file.startsWith(ROOT) || file.includes('/node_modules/') || !/\.tsx?$/.test(file)) return next(url, ctx);
  if (!compiled.has(file)) {
    const fileName = fileURLToPath(file);
    compiled.set(
      file,
      ts.transpileModule(readFileSync(fileName, 'utf8'), {
        fileName,
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, verbatimModuleSyntax: false },
      }).outputText,
    );
  }
  return { shortCircuit: true, format: 'module', source: compiled.get(file) };
}
