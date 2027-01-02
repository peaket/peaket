// 오류 응답 린트(ADR-0723 결정 7)의 시험. 실행: cd packages/config && node --test eslint/problem-responses.test.mjs
import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { PROBLEM_RESPONSE_EXCEPTIONS, problemResponseConfigs } from './problem-responses.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CONFIGS = [{ files: ['**/*.ts'], languageOptions: { parser: tsParser } }, ...problemResponseConfigs(['services/*/src'])];
const lint = (code, filename = 'services/core-svc/src/a.ts') => new Linter().verify(code, CONFIGS, { filename }).map((m) => m.messageId);

for (const [what, code, expected] of [
  ['형식을 글자로 적음', "reply.header('content-type', 'application/problem+json');", ['media']],
  ['이름 없는 본문을 손으로 만듦', "const body = { type: 'about:blank', status: 404 };", ['body']],
  ['이름 주소를 글자로 적은 본문', "send({ type: 'https://peaket.example/problems/sold-out', status: 410 });", ['body']],
  ['이름 주소를 템플릿으로 이은 본문', 'send({ type: `https://peaket.example/problems/${name}` });', ['body']],
  ['이름·상태·제목 표', "const T = { A: { type: 'sold-out', status: 410, title: '매진되었습니다' } };", ['table']],
  ['본문 없이 4xx를 보냄', 'reply.code(404).send();', ['send']],
  ['node 서버로 5xx를 보냄', "res.writeHead(500, { 'content-type': 'application/json' });", ['send']],
]) {
  test(`ADR-0723 막는다: ${what}`, () => assert.deepEqual(lint(code), expected));
}

for (const [what, code] of [
  ['이름만 넘기는 ProblemError', "throw new ProblemError({ type: 'sold-out', detail: '방금 매진되었습니다' });"],
  ['오류 이름만 적은 표', "const T = { SOLD_OUT: { type: 'sold-out', normalBranch: true } };"],
  ['공용 함수로 만든 이름 없는 오류', 'reply.code(405).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(namelessProblem(405)));'],
  ['성공 상태', 'reply.code(204).send();'],
  ['오류가 아닌 객체', "const schema = { type: 'object', title: '요청', status: 1 };"],
  ['로그 줄의 상태 코드', "log.warn({ status: 409, code: 'rounds-changed' });"],
]) {
  test(`ADR-0723 받는다: ${what}`, () => assert.deepEqual(lint(code), []));
}

test('ADR-0723 예외로 둔 파일은 막지 않고, 예외마다 실제 파일과 까닭이 있다', () => {
  assert.deepEqual(lint("reply.code(400).send({ code: 'INVALID_REQUEST' });", 'services/pg-simulator/src/server.ts'), []);
  for (const { file, why } of PROBLEM_RESPONSE_EXCEPTIONS) {
    assert.ok(globSync(file, { cwd: ROOT }).length > 0, `없는 파일을 예외로 두었다: ${file}`);
    assert.ok(why.length > 10, file);
  }
});
