// 오류 응답 린트(ADR-0723 결정 7, docs/api/guidelines.md §2). 서비스는 오류를 던지기만 하고, 본문은 공용 전역 필터(packages/platform/src/problem-filter.ts)가 만든다.
// 손으로 만든 오류는 칸이 빠지거나(title·status) 형식이 달라지고(content-type), 상태 코드·제목이 목록과 어긋난다.
// 막는 것 넷
// - 글자로 적은 Problem 형식(application/problem+json): PROBLEM_CONTENT_TYPE을 쓴다
// - 글자로 적은 오류 본문({ type: 'about:blank' 또는 오류 이름 주소, … }): ProblemError나 namelessProblem을 쓴다
// - 이름·상태 코드·제목을 한 객체에 적은 오류 표: 상태 코드와 제목은 계약의 목록에서 온다
// - 4xx·5xx를 바로 보내는 호출(reply.code(404)·res.writeHead(500) 등): ProblemError나 Nest의 HTTP 예외를 던진다.
//   같은 식 안에서 namelessProblem으로 본문을 만들면 받는다(전역 필터를 거치지 않는 서버)
// 시험은 problem-responses.test.mjs다.
const PROBLEM_MEDIA = /application\/problem\+json/;
const PROBLEM_URI = /^(?:about:blank$|https:\/\/peaket\.example\/problems\/)/;
const SEND_STATUS = new Set(['code', 'status', 'writeHead', 'sendStatus']);

/**
 * 오류 본문을 직접 만드는 것이 맞는 파일(파일과 까닭). 바깥 표준이나 다른 회사의 형식을 따르거나 오류 API가 아닌 곳이다
 * @type {{ file: string, why: string }[]}
 */
export const PROBLEM_RESPONSE_EXCEPTIONS = [
  { file: 'services/pg-simulator/src/**/*.ts', why: '결제사 흉내 서버는 토스페이먼츠·포트원의 오류 형식을 그대로 낸다(ADR-0029)' },
  { file: 'services/identity-svc/src/modules/session/inbound/scanner-authorization.controller.ts', why: '기기 승인 토큰의 400은 OAuth 오류 형식이다(RFC 8628 §3.5)' },
  { file: 'services/bundle/src/management.ts', why: '합본의 관리 포트는 쿠버네티스 프로브와 지표 수집기만 읽는다' },
  { file: 'services/v0-monolith/src/gateway/**/*.ts', why: 'v0의 입구는 Nest 앞의 프록시라 게이트웨이처럼 이름 없는 Problem을 직접 만든다' },
  { file: 'services/v0-monolith/src/modules/inventory/inbound/delta-socket.ts', why: '웹소켓 업그레이드 거절은 상태 줄만 낸다. 브라우저 스크립트는 본문을 읽지 못한다' },
];

const MESSAGES = {
  media: 'Problem 형식을 글자로 적지 않는다. @peaket/platform의 PROBLEM_CONTENT_TYPE을 쓴다(ADR-0723)',
  body: '오류 본문을 손으로 만들지 않는다. ProblemError를 던지거나, 전역 필터를 거치지 않는 서버면 namelessProblem을 쓴다(@peaket/platform, ADR-0723)',
  table: '오류의 상태 코드와 제목을 따로 적지 않는다. 이름만 적으면 계약의 목록(openapi x-peaket-problem-types)에서 온다(ADR-0723)',
  send: '4xx·5xx를 바로 보내지 않는다. ProblemError나 Nest의 HTTP 예외를 던진다. 전역 필터를 거치지 않는 서버면 본문을 namelessProblem으로 만든다(ADR-0723)',
};

const staticText = (node) => {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  return node?.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : null;
};
const isErrorStatus = (node) => node?.type === 'Literal' && Number.isInteger(node.value) && node.value >= 400 && node.value <= 599;

function propertyOf(object, name) {
  const found = object.properties.find((p) => p.type === 'Property' && !p.computed && (p.key.name ?? p.key.value) === name);
  return found?.value;
}

/** 이 호출이 든 문장의 글 */
function statementText(node, source) {
  let at = node;
  while (at.parent && !/Statement$|^VariableDeclaration$|^ArrowFunctionExpression$/.test(at.parent.type)) at = at.parent;
  return source.getText(at);
}

const noHandmadeProblem = {
  meta: { type: 'problem', schema: [], messages: MESSAGES },
  create(context) {
    const checkMedia = (node) => {
      if (PROBLEM_MEDIA.test(staticText(node) ?? '')) context.report({ node, messageId: 'media' });
    };
    return {
      Literal: checkMedia,
      TemplateLiteral: checkMedia,
      ObjectExpression(node) {
        const type = staticText(propertyOf(node, 'type'));
        if (type === null) return;
        if (PROBLEM_URI.test(type)) context.report({ node, messageId: 'body' });
        else if (isErrorStatus(propertyOf(node, 'status')) && propertyOf(node, 'title')) context.report({ node, messageId: 'table' });
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== 'MemberExpression' || callee.computed || !SEND_STATUS.has(callee.property.name) || !isErrorStatus(node.arguments[0])) return;
        if (!statementText(node, context.sourceCode).includes('namelessProblem(')) context.report({ node, messageId: 'send' });
      },
    };
  },
};

export const problemResponsesPlugin = { rules: { 'no-handmade-problem': noHandmadeProblem } };

/** @param {string[]} roots 서비스 소스 뿌리(예: 'services/*\/src') */
export function problemResponseConfigs(roots, { exceptions = PROBLEM_RESPONSE_EXCEPTIONS } = {}) {
  const rule = 'peaket-problem/no-handmade-problem';
  return [
    { files: roots.map((r) => `${r}/**/*.ts`), plugins: { 'peaket-problem': problemResponsesPlugin }, rules: { [rule]: 'error' } },
    { files: exceptions.map((e) => e.file), rules: { [rule]: 'off' } },
  ];
}
