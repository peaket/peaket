// 서버 값 읽기 린트(docs/frontend.md §3.1.1, ADR-0600). 화면이 useEffect와 손으로 든 상태로 REST를 부르는 새 코드를 막고 TanStack Query를 쓰게 한다.
// 쓰는 곳은 저장소 뿌리의 eslint.config.mjs다(serverStateConfigs). 시험은 server-state.test.mjs다.
// - no-effect-read: useEffect·useLayoutEffect 안에서 REST를 부르거나, 파트너 앱의 옛 읽기 훅 useAsync를 쓰면 알린다.
//   같은 파일의 함수는 따라 들어가 보고, 다른 파일의 함수는 그 파일이 REST를 부르고 이름이 읽기(load·fetch·read·get·list 등)일 때 REST로 본다.
//   두 파일을 건너 부르는 것과 이름이 읽기가 아닌 함수는 보지 못한다.
// - no-stored-cache: 서버 값 캐시를 브라우저 저장소에 남기는 부속(persist)과 개발 도구를 가져오지 않는다(§3.12).
// 규칙을 들이기 전부터 있던 것은 server-state-baseline.json에 파일마다 개수로 두고 줄이기만 한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tsParser from '@typescript-eslint/parser';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BASELINE_FILE = fileURLToPath(new URL('./server-state-baseline.json', import.meta.url));

export const SERVER_STATE_APPS = ['apps/web', 'apps/partner', 'apps/console-host'];

const EFFECTS = new Set(['useEffect', 'useLayoutEffect']);
/** 부르면 곧 REST인 이름 */
const REST_CALLS = new Set(['withFanRefresh', 'partnerApi', 'browserApiClient', 'fetch']);
const READ_NAME = /^(?:load|fetch|read|get|list|refresh|search|find|poll|sync)(?=[A-Z]|$)/;
/** 늦게 가져오면 곧 REST를 부르려는 것인 모듈 */
const REST_MODULE = /^@peaket\/api-client(?:\/endpoints\/.+)?$|^@\/shared\/api$/;
/** 이 글이 있는 파일은 REST를 부르는 파일이다 */
const REST_TEXT = /@peaket\/api-client\/endpoints\/|\bpartnerApi\(\)|\bwithFanRefresh\(|\bOPERATIONS\.|\bensureConsoleApi\(/;
const STORED_CACHE = /^@tanstack\/(?:.*persist.*|.*devtools.*|query-broadcast-client.*)$/;

const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;

/** 앱 안의 가져오기(@/·상대 경로)를 실제 파일로. 못 찾거나 바깥 패키지면 undefined */
function resolveInApp(importer, spec, src) {
  const base = spec.startsWith('@/') ? path.join(src, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(importer), spec) : undefined;
  return base && [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')].find(isFile);
}

const restFiles = new Map();
/** 파일이 REST를 부르는가. 다시 내보내기만 하는 공개 파일(index.ts)이면 그 안쪽 파일까지 본다 */
function callsRest(file, src, depth = 0) {
  if (!file || depth > 2) return false;
  if (!restFiles.has(file)) {
    const text = fs.readFileSync(file, 'utf8');
    const inner = [...text.matchAll(/export\s+(?:\*|\{[^}]*\})\s+from\s+'([^']+)'/g)].map((m) => resolveInApp(file, m[1], src));
    restFiles.set(file, REST_TEXT.test(text) || inner.some((f) => callsRest(f, src, depth + 1)));
  }
  return restFiles.get(file);
}

const isFunction = (node) => node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression' || node?.type === 'FunctionDeclaration';

/** 이름이 가리키는 정의(가장 가까운 범위부터) */
function definitionOf(sourceCode, identifier) {
  for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable.defs[0];
  }
  return undefined;
}

/** 같은 파일에서 정한 함수의 몸(useCallback으로 감싼 것 포함). 아니면 undefined */
function localFunction(definition) {
  // 매개변수의 정의 노드는 그것을 받는 함수 전체다. 따라가면 props만 읽는 효과도 부품 안의 모든 호출을 부르는 것이 된다
  if (definition?.type === 'Parameter') return undefined;
  if (isFunction(definition?.node)) return definition.node;
  const init = definition?.node?.type === 'VariableDeclarator' ? definition.node.init : undefined;
  if (isFunction(init)) return init;
  return init?.type === 'CallExpression' ? init.arguments.find(isFunction) : undefined;
}

const noEffectRead = {
  meta: {
    type: 'problem',
    docs: { description: '화면은 useEffect로 REST를 부르지 않고 TanStack Query로 읽는다(ADR-0600)' },
    schema: [
      {
        type: 'object',
        properties: { root: { type: 'string' }, src: { type: 'string' }, allowed: { type: 'object', additionalProperties: { type: 'integer' } } },
        required: ['src'],
        additionalProperties: false,
      },
    ],
    messages: {
      effect: 'useEffect 안에서 REST를 부르지 않는다. useQuery로 읽으면 같은 요청이 하나로 묶이고 쓰기 뒤에 다시 받는다(docs/frontend.md §3.1.1, ADR-0600)',
      useAsync: '새 읽기는 useAsync가 아니라 useQuery와 asyncReadOf를 쓴다(docs/frontend.md §3.1.1, ADR-0600)',
    },
  },
  create(context) {
    const { root = context.cwd, src, allowed = {} } = context.options[0];
    const { sourceCode, filename } = context;
    const found = [];

    /** 다른 파일에서 가져온 이름이 REST를 부르는 읽기인가 */
    function isRestImport(definition, name) {
      if (definition?.type !== 'ImportBinding') return false;
      const spec = definition.parent.source.value;
      if (spec.startsWith('@peaket/api-client/endpoints/')) return true;
      return READ_NAME.test(name) && callsRest(resolveInApp(filename, spec, src), src);
    }

    /** 이 노드 아래에서 REST를 부르는가. 같은 파일의 함수는 한 번씩 따라 들어간다 */
    function reachesRest(node, seen) {
      if (!node || seen.has(node)) return false;
      seen.add(node);
      if (node.type === 'ImportExpression' && REST_MODULE.test(node.source.value ?? '')) return true;
      if (node.type === 'Identifier' && node.parent.type !== 'MemberExpression') {
        const definition = definitionOf(sourceCode, node);
        if (REST_CALLS.has(node.name) && node.parent.type === 'CallExpression' && node.parent.callee === node) return true;
        if (isRestImport(definition, node.name) || reachesRest(localFunction(definition), seen)) return true;
      }
      return (sourceCode.visitorKeys[node.type] ?? []).some((key) => [node[key]].flat().some((child) => child && reachesRest(child, seen)));
    }

    return {
      CallExpression(node) {
        const name = node.callee.type === 'Identifier' ? node.callee.name : node.callee.type === 'MemberExpression' ? node.callee.property.name : undefined;
        if (name === 'useAsync') found.push({ node, messageId: 'useAsync' });
        else if (EFFECTS.has(name) && reachesRest(node.arguments[0], new Set())) found.push({ node, messageId: 'effect' });
      },
      // 개수로 견준다. 있던 것 가운데 무엇이 새것인지는 가릴 수 없어, 넘으면 모두 알린다
      'Program:exit'() {
        const file = path.relative(root, filename).split(path.sep).join('/');
        if (found.length > (allowed[file] ?? 0)) for (const problem of found) context.report(problem);
      },
    };
  },
};

const noStoredCache = {
  meta: {
    type: 'problem',
    docs: { description: '서버 값 캐시를 저장소에 남기는 부속과 개발 도구를 싣지 않는다(docs/frontend.md §3.12, ADR-0600)' },
    schema: [],
    messages: { stored: "'{{name}}'은(는) 쓰지 않는다. 서버 값 캐시에는 개인정보가 들어 메모리에만 둔다(docs/frontend.md §3.12, ADR-0600)" },
  },
  create(context) {
    const check = ({ source }) => {
      if (typeof source?.value === 'string' && STORED_CACHE.test(source.value)) context.report({ node: source, messageId: 'stored', data: { name: source.value } });
    };
    return { ImportDeclaration: check, ImportExpression: check, ExportNamedDeclaration: check, ExportAllDeclaration: check };
  },
};

export const serverStatePlugin = { rules: { 'no-effect-read': noEffectRead, 'no-stored-cache': noStoredCache } };

/** 파일 → 허용한 개수 */
export const readServerStateBaseline = () => JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')).files;

/** 뿌리 eslint.config.mjs가 펼쳐 넣는 설정 묶음 */
export function serverStateConfigs({ root = ROOT, apps = SERVER_STATE_APPS, allowed = readServerStateBaseline() } = {}) {
  return apps.map((app) => ({
    files: [`${app}/src/**/*.{ts,tsx}`, `${app}/app/**/*.{ts,tsx}`],
    ignores: ['**/*.test.*', '**/*.stories.*'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
    plugins: { 'peaket-server-state': serverStatePlugin },
    rules: {
      'peaket-server-state/no-effect-read': ['error', { root, src: path.join(root, app, 'src'), allowed }],
      'peaket-server-state/no-stored-cache': 'error',
    },
  }));
}
