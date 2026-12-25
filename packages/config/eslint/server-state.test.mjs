// 서버 값 읽기 린트 시험(server-state.mjs, ADR-0600). 실행: pnpm --filter @peaket/config test
// 임시 폴더에 앱 모양을 만들고 진짜 ESLint로 돌린다. 기준선은 저장소의 화면 코드와 견준다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { readServerStateBaseline, serverStateConfigs } from './server-state.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
/** 기준선에 남은 개수의 합. 화면을 옮길 때마다 줄인다. 늘리지 않는다 */
const BASELINE_MAX = 109;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'server-state-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (rel, text) => {
  const file = path.join(tmp, 'apps/partner/src', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
put('model/api.ts', "export async function loadRows() { const { x } = await import('@peaket/api-client/endpoints/ops'); return x(); }\nexport const formatRow = (r) => r;\n");
put('entities/row/index.ts', "export { loadRows } from '../../model/api';\n");
put('model/text.ts', 'export const loadText = () => "글";\n');

/** 화면 파일 하나를 린트해 걸린 규칙의 이름을 돌려준다 */
async function lint(code, allowed = {}) {
  const eslint = new ESLint({ cwd: tmp, overrideConfigFile: true, overrideConfig: serverStateConfigs({ root: tmp, apps: ['apps/partner'], allowed }) });
  const [result] = await eslint.lintText(code, { filePath: path.join(tmp, 'apps/partner/src/ui/Screen.tsx') });
  return result.messages.map((m) => `${m.ruleId}:${m.messageId}`);
}
const EFFECT = 'peaket-server-state/no-effect-read:effect';

for (const [n, what, code] of [
  ['①', '생성 호출 함수를 늦게 가져온다', "useEffect(() => { void (async () => { const m = await import('@peaket/api-client/endpoints/ops'); m.a(); })(); }, []);"],
  ['②', '같은 파일의 useCallback 함수로 부른다', "const load = useCallback(async () => { await withFanRefresh(() => x()); }, []);\nuseEffect(() => { load(); }, [load]);"],
  ['③', '다른 파일의 읽기 함수를 부른다', "import { loadRows } from '../model/api';\nuseEffect(() => { loadRows().then(setRows); }, []);"],
  ['④', '공개 파일(index.ts)을 거친 읽기 함수를 부른다', "import { loadRows } from '@/entities/row';\nReact.useEffect(() => { loadRows().then(setRows); }, []);"],
  ['⑤', 'fetch를 바로 부른다', "useLayoutEffect(() => { fetch('/x'); }, []);"],
]) {
  test(`FE-T50 린트 ${n} useEffect 안에서 ${what} → 막는다`, async () => assert.deepEqual(await lint(code), [EFFECT]));
}

for (const [n, what, code] of [
  ['⑥', 'REST가 아닌 효과', "import { formatRow } from '../model/api';\nimport { loadText } from '../model/text';\nuseEffect(() => { document.title = loadText() + formatRow(1); }, []);"],
  ['⑦', '누를 때 부르는 REST', "import { loadRows } from '../model/api';\nconst onClick = () => loadRows();\nuseEffect(() => { focus(); }, []);"],
  ['⑦-2', 'props만 읽는 효과(같은 부품의 다른 곳에서 REST를 불러도)', "function Screen({ id, open }) { const save = () => fetch('/x'); useEffect(() => { if (open) focus(id); }, [id, open]); return save; }"],
  ['⑧', 'useQuery', "import { loadRows } from '../model/api';\nconst q = useQuery({ queryKey: ['a'], queryFn: loadRows });"],
]) {
  test(`FE-T50 린트 ${n} ${what}는 받는다`, async () => assert.deepEqual(await lint(code), []));
}

test('FE-T50 린트 ⑨ 파트너 앱의 옛 읽기 훅 useAsync도 막는다', async () => {
  assert.deepEqual(await lint("const r = useAsync('k', (s) => load(s));"), ['peaket-server-state/no-effect-read:useAsync']);
});

test('FE-T50 린트 ⑩ 기준선이 허용한 개수까지는 받고, 하나라도 넘으면 알린다', async () => {
  const one = "useEffect(() => { fetch('/a'); }, []);";
  const allowed = { 'apps/partner/src/ui/Screen.tsx': 1 };
  assert.deepEqual(await lint(one, allowed), []);
  assert.deepEqual(await lint(`${one}\n${one}`, allowed), [EFFECT, EFFECT]);
});

for (const name of ['@tanstack/react-query-persist-client', '@tanstack/query-async-storage-persister', '@tanstack/react-query-devtools']) {
  test(`FE-T50 린트 ⑪ ${name}을 가져오지 않는다`, async () => {
    assert.deepEqual(await lint(`import { x } from '${name}';`), ['peaket-server-state/no-stored-cache:stored']);
  });
}

test('FE-T50 린트 ⑫ 기준선은 지금 화면 코드의 개수와 똑같고 늘지 않았다(옮긴 화면은 기준선에서도 지운다)', async () => {
  const eslint = new ESLint({ cwd: REPO, overrideConfigFile: true, overrideConfig: serverStateConfigs({ allowed: {} }), allowInlineConfig: false });
  const results = await eslint.lintFiles(['apps/web/src', 'apps/web/app', 'apps/partner/src', 'apps/partner/app', 'apps/console-host/src']);
  assert.ok(results.length > 500, `본 파일이 ${results.length}개뿐이다`);
  const now = Object.fromEntries(
    results
      .map((r) => [path.relative(REPO, r.filePath).split(path.sep).join('/'), r.messages.filter((m) => m.ruleId === 'peaket-server-state/no-effect-read').length])
      .filter(([, count]) => count > 0),
  );
  const baseline = readServerStateBaseline();
  assert.deepEqual(baseline, now);
  assert.equal(Object.values(baseline).reduce((a, b) => a + b, 0), BASELINE_MAX);
});
