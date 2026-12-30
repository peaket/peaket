// 화면 글 린트 시험(screen-text.mjs, d5 §9.2). 실행: pnpm --filter @peaket/config test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';
import { screenTextConfigs } from './screen-text.mjs';

const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: screenTextConfigs() });
async function lint(code, filePath = 'apps/partner/src/_pages/x/ui/Screen.tsx') {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId).map((m) => m.message.match(/'([^']+)'/)[1]);
}

test('d5 §9.2 화면 글 ① JSX 글·문자열·템플릿 글자 속 명령 번호와 정책 번호를 막는다', async () => {
  assert.deepEqual(await lint('export const A = () => <p>명령 1로 목표를 정하세요</p>;'), ['명령 1']);
  assert.deepEqual(await lint("export const a = '상한을 넘습니다(POL-032)';"), ['POL-032']);
  assert.deepEqual(await lint('export const a = (n) => `${n}%를 넘습니다(ADR-0051)`;'), ['ADR-0051']);
});

test('d5 §9.2 화면 글 ② 명령의 이름·건수, 대응 절차 번호, 자료 열쇠, 주석은 막지 않는다', async () => {
  const code = "// 명령 1(POL-032)\nexport const a = ['[동시 예매 인원] 명령으로 정합니다', '적용 중인 명령 1건', '대응 절차 RB-07', 'SCR-021'];";
  assert.deepEqual(await lint(code), []);
});

test('d5 §9.2 화면 글 ③ 시안 보드와 개발용 화면 목록은 보지 않는다', async () => {
  const code = "export const a = '명령 1로 정합니다';";
  assert.deepEqual(await lint(code, 'apps/console-host/src/pages/dashboard/ui/board-d.tsx'), []);
  assert.deepEqual(await lint(code, 'apps/console-host/src/app/preview/screens.a.ts'), []);
  assert.deepEqual(await lint(code, 'apps/widgets/queue/src/QueueOrderWidget.tsx'), ['명령 1']);
});
