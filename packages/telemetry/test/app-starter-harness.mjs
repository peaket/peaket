// 앱 넷의 오류 수집 시작 조각을 실제로 평가해 잇기를 보는 시험 도구(F0112L ⑤, FIX-sentry-lazy-2026-12-14).
// 앱 원본은 번들러 해석(확장자 없는 상대 경로·.tsx·import.meta.env)을 쓰므로, 시험 안에서만 Node 모듈 훅으로 그 해석을 흉내 낸다.
// 바꿔 끼우는 것은 공용 모듈 둘의 입구뿐이고(받은 인자를 적기만 한다), 그 안의 대기열·가림·SDK는 F0112L ①~③·⑦이 진짜로 본다.
// 쓰는 곳은 앱마다 node --test로 따로 도는 시험 파일이라 훅이 다른 시험에 새지 않는다.
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LAZY = '@peaket/telemetry/sentry-lazy';
const SDK = '@peaket/telemetry/sentry';

const rec = { queued: [], started: [], sdkModuleLoads: 0 };
globalThis.__peaketStarterRec = rec;

const asModule = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS = {
  [LAZY]: asModule('export const queueErrorsUntilLoaded = (...args) => void globalThis.__peaketStarterRec.queued.push(args);'),
  [SDK]: asModule('globalThis.__peaketStarterRec.sdkModuleLoads += 1; export const startBrowserErrorReporting = (o) => { globalThis.__peaketStarterRec.started.push(o); return { enabled: true, reason: "enabled", close() {} }; };'),
};

let run = 0;

registerHooks({
  resolve(specifier, context, next) {
    if (STUBS[specifier]) return { url: `${STUBS[specifier]}//${run}`, format: 'module', shortCircuit: true };
    const parent = context.parentURL && context.parentURL.startsWith('file:') ? new URL(context.parentURL) : undefined;
    if (parent?.searchParams.has('starter') && specifier.startsWith('.')) {
      const base = new URL(specifier, parent);
      for (const ext of ['', '.ts', '.tsx', '/index.ts']) {
        const url = new URL(base.pathname + ext, 'file:');
        if (/\.\w+$/.test(url.pathname) && existsSync(url)) {
          url.search = parent.search;
          return { url: url.href, format: 'module', shortCircuit: true };
        }
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('file:') || !new URL(url).searchParams.has('starter')) return next(url, context);
    const source = readFileSync(fileURLToPath(url.split('?')[0]), 'utf8');
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(source).replaceAll('import.meta.env', 'globalThis.__peaketViteEnv') };
  },
});

/**
 * 첫 묶음 파일을 새로 평가하고, 시작 조각에 넘긴 싣기 함수까지 불러 본다.
 * @param {string} file 첫 묶음 파일의 절대 경로
 * @param {{ browser?: boolean, processEnv?: Record<string, string>, viteEnv?: Record<string, string>, define?: Record<string, string> }} o
 * @returns {Promise<{ queueCalls: number, sdkLoadedAtStart: boolean, startWith(take: () => unknown[]): Promise<object> }>}
 */
export async function evaluateStarter(file, { browser = true, processEnv = {}, viteEnv = {}, define = {} } = {}) {
  run += 1;
  rec.queued = [];
  rec.started = [];
  rec.sdkModuleLoads = 0;
  const savedEnv = new Map(Object.keys(processEnv).map((k) => [k, process.env[k]]));
  Object.assign(process.env, processEnv);
  Object.assign(globalThis, define);
  globalThis.__peaketViteEnv = viteEnv;
  if (browser) globalThis.window = globalThis;
  else delete globalThis.window;
  const restore = () => {
    for (const [k, v] of savedEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const k of Object.keys(define)) delete globalThis[k];
    delete globalThis.__peaketViteEnv;
    delete globalThis.window;
  };
  try {
    const url = pathToFileURL(file);
    url.searchParams.set('starter', String(run));
    await import(url.href);
  } catch (e) {
    restore();
    throw e;
  }
  const queued = rec.queued;
  const sdkLoadedAtStart = rec.sdkModuleLoads > 0;
  if (queued.length === 0) restore();
  return {
    queueCalls: queued.length,
    sdkLoadedAtStart,
    async startWith(take) {
      try {
        const module = await queued[0][0]();
        if (rec.started.length !== 0) throw new Error('시작 모듈이 start를 부르기 전에 SDK를 켰다');
        module.start(take);
        if (rec.started.length !== 1) throw new Error(`SDK 시작을 ${rec.started.length}번 불렀다`);
        return rec.started[0];
      } finally {
        restore();
      }
    },
  };
}

/** 주석을 뺀 원본에서 값으로 가져오는 모듈(import type은 뺀다)과 import()로 부르는 모듈 */
export function importsIn(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const fixed = [...code.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"();]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const lazy = [...code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  return { fixed, lazy };
}
