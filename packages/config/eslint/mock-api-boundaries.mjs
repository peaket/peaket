// 가짜 API(apps/web/scripts/mock-api)의 가져오기 방향 린트(ADR-0634 결정 2). 기능 폴더 하나만 읽고 고칠 수 있게 지킨다. 시험은 mock-api-boundaries.test.mjs다.
// - feature-isolation: 기능 폴더는 자기 폴더와 공용 폴더(shared·fixtures)만 가져온다. 기능을 잇는 일은 뿌리 파일(server.ts·demo.mjs)이 한다.
// - rules-without-http: 기능 폴더에서 HTTP와 MSW를 아는 것은 handlers.ts뿐이다. 업무 규칙은 값을 받아 값을 돌려준다.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tsParser from '@typescript-eslint/parser';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MOCK_API = 'apps/web/scripts/mock-api';
/** 어느 기능이나 가져와도 되는 폴더: 답을 만드는 도구와 고정 자료 */
const COMMON = ['shared', 'fixtures'];
/** 공용 폴더에서 업무 규칙이 써도 되는 파일. 나머지는 HTTP 요청·답을 다룬다 */
const PLAIN_TOOLS = ['shared/rejection', 'shared/image', 'shared/time'];
const HTTP_PACKAGE = /^(?:msw|ws|(?:node:)?https?)(?:\/|$)/;

/** 가짜 API 폴더 안의 자리. folder가 null이면 뿌리 파일이고, 폴더 밖이면 null이다 */
function placeOf(mockApi, file) {
  const parts = path.relative(mockApi, file).split(path.sep);
  if (parts[0] === '..' || path.isAbsolute(parts[0])) return null;
  return { folder: parts.length > 1 ? parts[0] : null, name: parts.join('/').replace(/\.\w+$/, '') };
}

/** 가져오기가 놓인 모든 자리를 본다. 타입만 가져와도 결합이므로 가리지 않는다 */
function onImport(check) {
  const visit = (node) => typeof node.source?.value === 'string' && check(node.source);
  return { ImportDeclaration: visit, ExportNamedDeclaration: visit, ExportAllDeclaration: visit, ImportExpression: visit };
}

const targetOf = (mockApi, importer, spec) => (spec.startsWith('.') ? placeOf(mockApi, path.resolve(path.dirname(importer), spec)) : null);
const schema = [{ type: 'object', properties: { mockApi: { type: 'string' } }, required: ['mockApi'], additionalProperties: false }];

const featureIsolation = {
  meta: {
    type: 'problem',
    docs: { description: '가짜 API의 기능 폴더는 자기 폴더와 공용 폴더만 가져온다(ADR-0634 결정 2)' },
    schema,
    messages: {
      feature: "'{{from}}' 기능은 '{{to}}'을(를) 가져오지 않는다. 함께 쓰는 자료는 fixtures/에 두고, 다른 기능의 상태는 server.ts가 함수로 넘긴다(ADR-0634)",
      common: "공용 폴더 '{{from}}'은(는) 기능이나 뿌리 파일 '{{to}}'을(를) 가져오지 않는다(ADR-0634)",
    },
  },
  create(context) {
    const [{ mockApi }] = context.options;
    const from = placeOf(mockApi, context.filename);
    if (!from?.folder) return {};
    return onImport((source) => {
      const to = targetOf(mockApi, context.filename, source.value);
      if (!to || to.folder === from.folder || COMMON.includes(to.folder)) return;
      context.report({ node: source, messageId: COMMON.includes(from.folder) ? 'common' : 'feature', data: { from: from.folder, to: to.name } });
    });
  },
};

const rulesWithoutHttp = {
  meta: {
    type: 'problem',
    docs: { description: '가짜 API의 업무 규칙 파일은 HTTP와 MSW를 모른다(ADR-0634 결정 2)' },
    schema,
    messages: { http: "업무 규칙 파일은 '{{spec}}'을(를) 가져오지 않는다. 요청을 읽고 답을 만드는 일은 handlers.ts에 둔다(ADR-0634)" },
  },
  create(context) {
    const [{ mockApi }] = context.options;
    const from = placeOf(mockApi, context.filename);
    if (!from?.folder || COMMON.includes(from.folder) || from.name === `${from.folder}/handlers`) return {};
    return onImport((source) => {
      const to = targetOf(mockApi, context.filename, source.value);
      const isHttpTool = to?.folder === 'shared' && !PLAIN_TOOLS.includes(to.name);
      if (isHttpTool || HTTP_PACKAGE.test(source.value)) context.report({ node: source, messageId: 'http', data: { spec: source.value } });
    });
  },
};

/**
 * @param {{ root?: string }} [o]
 * @returns {import('eslint').Linter.Config[]}
 */
export function mockApiBoundaryConfigs({ root = ROOT } = {}) {
  const options = { mockApi: path.join(root, MOCK_API) };
  return [
    {
      files: [`${MOCK_API}/**/*.{ts,mjs}`],
      ignores: ['**/*.test.*'],
      languageOptions: { parser: tsParser, parserOptions: { sourceType: 'module' } },
      plugins: { 'peaket-mock-api': { rules: { 'feature-isolation': featureIsolation, 'rules-without-http': rulesWithoutHttp } } },
      rules: { 'peaket-mock-api/feature-isolation': ['error', options], 'peaket-mock-api/rules-without-http': ['error', options] },
    },
  ];
}
