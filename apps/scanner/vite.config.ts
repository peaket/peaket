// 게이트 스캐너 개발·빌드 설정(Vite 8 + React, docs/frontend.md §2.3).
// - 경로 이동은 앱 안의 작은 경로 고르기(src/app/router.tsx)가 하므로, 모든 주소에 index.html을 준다(appType 'spa').
// - SEED 부품 CSS를 층(@layer seed-components) 안으로 싣는 `seed-layered` 조건을 기본 조건에 더한다(d2 §1).
// - PWA(vite-plugin-pwa)·서비스 워커·Dexie·판정 Worker는 이 퍼블리싱 단계에서 붙이지 않는다(wbs 5.x).
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultClientConditions, defineConfig, type Plugin } from "vite";

const scannerVersion = (JSON.parse(readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8")) as { version: string }).version;

// SEED CSS 층 PoC 빌드(FE-T36, tools/web-checks/seed-css/)는 탐침 화면(poc-seed-css.html) 하나만 묶는다(운영 빌드처럼 진입점 하나)
const seedCssPoc = process.env.PEAKET_POC === "seed-css";
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/** 스태프 토큰 저장소(key-store.ts)가 남기는 비밀이 아닌 표시 쿠키와 같은 이름(앞은 https, 뒤는 http) */
const SESSION_HINT_COOKIES = ["__Host-peaket_scanner_session", "peaket_scanner_session"];
const LIVE_PROTECTED_PATHS = new Set(["/", "/setup", "/scan", "/sync", "/manage"]);
const liveByDefault = process.env.VITE_SCANNER_LIVE === "1";

function hasSessionHint(cookieHeader: string | undefined): boolean {
  return (cookieHeader ?? "")
    .split(";")
    .some((part) => SESSION_HINT_COOKIES.some((name) => part.trim() === `${name}=1`));
}

/**
 * 실제 연결 모드에서 보호 화면(근무 준비·스캔·동기화·현장 관리) 요청을 HTML을 내보내기 전에 /login으로 보낸다.
 * 스태프 토큰은 IndexedDB에 있어 서버가 직접 볼 수 없으므로, 로그인 때 함께 심는 표시 쿠키로 로그인 여부를 먼저 가른다.
 * 쿠키가 남아 있지만 토큰이 만료됐으면 앱(live-runtime)이 토큰을 확인하고 곧바로 /login으로 보낸다.
 */
function scannerAuthGate(req: { method?: string; url?: string; headers: { cookie?: string } }, res: { statusCode: number; setHeader(k: string, v: string): void; end(): void }, next: () => void): void {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return next();
  let url: URL;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    return next();
  }
  if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/@") || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/")) return next();
  const pathname = url.pathname.length > 1 && url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  if (!LIVE_PROTECTED_PATHS.has(pathname)) return next();
  const liveParam = url.searchParams.get("live");
  const live = liveParam === "1" || (liveParam !== "0" && liveByDefault);
  if (!live || hasSessionHint(req.headers.cookie)) return next();
  res.statusCode = 302;
  res.setHeader("Location", `/login${url.search}`);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

function scannerAuthGatePlugin(): Plugin {
  const attach = (server: { middlewares: { use(fn: typeof scannerAuthGate): unknown } }) => {
    server.middlewares.use(scannerAuthGate);
  };
  return {
    name: "scanner-auth-gate",
    configureServer(server) {
      attach(server);
    },
    configurePreviewServer(server) {
      attach(server);
    },
  };
}

function scannerApiProxy(): Record<string, { target: string; changeOrigin: boolean }> | undefined {
  const target = process.env.PEAKET_SCANNER_PROXY_TARGET?.trim();
  if (!target) return undefined;
  // 로컬 gateway 대역(또는 실제 gateway)으로 같은 출처 /v1/scanner 요청을 넘긴다. Host·Origin은 그대로 둔다
  return { "/v1/scanner": { target, changeOrigin: false } };
}

const apiProxy = scannerApiProxy();

export default defineConfig({
  appType: "spa",
  define: { __APP_VERSION__: JSON.stringify(process.env.VITE_SCANNER_APP_VERSION ?? scannerVersion) },
  plugins: [
    react(),
    tailwindcss(),
    scannerAuthGatePlugin(),
    {
      name: "scanner-precache-manifest",
      apply: "build",
      generateBundle(_options, bundle) {
        const assets = Object.keys(bundle)
          .filter((name) => name !== "sw.js" && !name.endsWith(".map") && name !== "sw-precache.json")
          .map((name) => `/${name}`);
        this.emitFile({ type: "asset", fileName: "sw-precache.json", source: JSON.stringify({ v: 1, assets }) });
      },
    },
  ],
  resolve: {
    conditions: ["seed-layered", ...defaultClientConditions],
  },
  server: { port: 3003, strictPort: true, ...(apiProxy ? { proxy: apiProxy } : {}) },
  preview: { port: 3003, strictPort: true, ...(apiProxy ? { proxy: apiProxy } : {}) },
  // 링크 없는 숨김 소스 맵(docs/frontend.md §5.18, FE-T21, BAS-220)
  // 서비스 워커는 /sw.js로 따로 묶는다(ES 모듈 등록). 앱 셸 캐시는 이 워커가 맡는다.
  build: seedCssPoc
    ? { sourcemap: "hidden", rolldownOptions: { input: { "poc-seed-css": page("./poc-seed-css.html") } } }
    : {
        sourcemap: "hidden",
        rolldownOptions: {
          input: { index: page("./index.html"), sw: page("./src/app/service-worker.ts") },
          output: { entryFileNames: (chunk) => (chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js") },
        },
      },
});
