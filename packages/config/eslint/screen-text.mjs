// 화면 글 린트: 관제·파트너 화면에 내부 번호를 보이지 않는다(docs/design/d5-screen-blueprint.md §9.2).
// 운영 명령은 번호(명령 1) 대신 화면에 적힌 이름([동시 예매 인원])으로, 정책·결정·화면·작업 번호(POL-032 등)는 빼고 뜻만 적는다.
// 사람이 찾아 따르는 대응 절차 번호(RB-07)와 경보 등급(SEV1)은 막지 않는다.
// 쓰는 곳은 저장소 뿌리의 eslint.config.mjs다. 시험은 screen-text.test.mjs다.
import tsParser from '@typescript-eslint/parser';

/** 문장 속 번호만 본다. 글자 전체가 번호 하나면 화면 목록의 열쇠 같은 자료 값이다 */
const INTERNAL_CODE = /명령 ?\d+(?!건|개|초|분)|\b(?:POL|LCH|FR|NFR|SCR|ADR|BAT|CMP)-\d+/;
const ONLY_CODE = /^\s*[A-Z]+-\d+\s*$/;

const noInternalCode = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { internalCode: "화면 글에 내부 번호 '{{code}}'를 적지 않는다. 운영 명령은 화면에 적힌 이름으로, 나머지는 뜻만 적는다(d5 §9.2)" },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text !== 'string' || ONLY_CODE.test(text)) return;
      const code = INTERNAL_CODE.exec(text)?.[0];
      if (code) context.report({ node, messageId: 'internalCode', data: { code } });
    };
    return {
      Literal: (node) => check(node, node.value),
      JSXText: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    };
  },
};

export const screenTextPlugin = { rules: { 'no-internal-code': noInternalCode } };

/** 시안 보드와 개발용 화면 목록, 시험·이야기는 운영 화면이 아니다 */
const NOT_SCREENS = ['**/board-*', '**/preview/**', '**/preview.*', '**/states/**', '**/states.ts', '**/*.test.*', '**/*.stories.*', 'apps/console-host/src/pages/commands/ui/Page.tsx'];

export const screenTextConfigs = () => [
  {
    files: ['apps/{console-host,partner}/src/**/*.{ts,tsx}', 'apps/widgets/*/src/**/*.{ts,tsx}', 'packages/ds/src/**/*.{ts,tsx}'],
    ignores: NOT_SCREENS,
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
    plugins: { 'peaket-screen-text': screenTextPlugin },
    rules: { 'peaket-screen-text/no-internal-code': 'error' },
  },
];
