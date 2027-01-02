// 요청 검사 실패가 가리킨 칸 읽기(ADR-0723 결정 3·6, docs/api/guidelines.md §2 '요청 검사 실패')
import { expect, test } from 'vitest';
import { ApiError, fieldErrorsOf, refusedFields } from '../src/index';

const answer = (body: Record<string, unknown>, status = 400) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/problem+json' } });
const refused = (errors: unknown) => answer({ type: 'https://peaket.example/problems/validation-failed', title: '보낸 값이 올바르지 않습니다', status: 400, instance: 'urn:uuid:ab810872-d913-48f0-8db8-0a910b1131a6', errors });
const FORM = { '#/title': 'title', '#/options': 'options' } as const;

test('ADR-0723 오류 한 건의 번호와 가리킨 칸을 읽는다. 목록의 한 칸이 틀리면 그 목록의 화면 칸이다', async () => {
  const e = await ApiError.from(refused([{ pointer: '#/options/0/name', code: 'missing' }, { pointer: '#/title', code: 'range' }, { pointer: '#/options/1', code: 'type' }]));
  expect(e.instance).toBe('urn:uuid:ab810872-d913-48f0-8db8-0a910b1131a6');
  expect(refusedFields(e, FORM)).toEqual(['options', 'title']);
});

test('ADR-0723 이름이 앞부분만 같은 칸과 화면에 없는 칸은 고르지 않는다', async () => {
  const e = await ApiError.from(refused([{ pointer: '#/titleEn', code: 'type' }, { pointer: '#', code: 'json' }, { parameter: 'title', code: 'type' }]));
  expect(fieldErrorsOf(e)).toHaveLength(3);
  expect(refusedFields(e, FORM)).toEqual([]);
});

test.each([
  ['다른 이름의 errors', () => answer({ type: 'https://peaket.example/problems/sale-policy-invalid', status: 422, errors: [{ pointer: '#/title' }] }, 422)],
  ['목록이 아닌 errors', () => refused('#/title')],
  ['errors가 없는 답', () => answer({ type: 'https://peaket.example/problems/validation-failed', status: 400 })],
  ['Problem이 아닌 답', () => new Response('<html>', { status: 400, headers: { 'content-type': 'text/html' } })],
])('ADR-0723 %s은 빈 목록이다', async (_name, res) => {
  expect(refusedFields(await ApiError.from(res()), FORM)).toEqual([]);
});
