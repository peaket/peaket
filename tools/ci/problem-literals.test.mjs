// 오류 본문 글자 검사(ADR-0723 결정 7)의 시험. 실행: node --test tools/ci/problem-literals.test.mjs tools/ci/problem-types.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { problemFaults } from './problem-literals.mjs';

const TYPES = new Map([['sold-out', { status: 410, title: '매진되었습니다' }]]);
const messages = (text) => problemFaults(text, TYPES).map((f) => `${f.line} ${f.message}`);
const URI = 'https://peaket.example/problems/';

for (const [what, text, expected] of [
  ['목록과 같은 본문', `{"type":"${URI}sold-out","title":"매진되었습니다","status":410}`, []],
  ['이름 없는 본문', "const B = { type: 'about:blank', title: 'Not Found', status: 404 };", []],
  ['값이 변수인 본문', "json({ type: 'about:blank', title, status, ...extra });", []],
  ['목록에 없는 이름', `\nconst T = '${URI}seat-taken';`, ['2 목록에 없는 오류 이름: seat-taken']],
  ['title이 빠진 본문', "json({ type: 'about:blank', status: 400 });", ['1 오류 본문에 title이 없다']],
  ['status가 빠진 본문', `{"type":"${URI}sold-out","title":"매진되었습니다"}`, ['1 오류 본문에 status이 없다']],
  ['상태 코드가 다른 본문', `{"type":"${URI}sold-out","title":"매진되었습니다","status":409}`, ['1 sold-out의 상태 코드는 410다(적힌 값 409)']],
  ['제목이 다른 본문', `{ type: '${URI}sold-out', title: '매진', status: 410 }`, ["1 sold-out의 제목은 '매진되었습니다'다(적힌 값 '매진')"]],
  ['표의 값이 다름', "  'sold-out': [410, '매진입니다'],", ["1 sold-out은 410 '매진되었습니다'다(적힌 값 410 '매진입니다')"]],
]) {
  test(`ADR-0723 ${what}`, () => assert.deepEqual(messages(text), expected));
}
