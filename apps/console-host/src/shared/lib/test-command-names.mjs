// 시험 도우미: 설계 문서의 '명령 1'을 화면에 적힌 명령 이름으로 바꾼다. 화면 글에는 번호를 쓰지 않는다(d5 §9.2).
// 이름은 옮겨 적지 않고 명령 목록 화면의 코드에서 읽는다.
import { readFileSync } from 'node:fs';

const CATALOG = readFileSync(new URL('../../pages/commands/ui/connected/CommandCatalog.tsx', import.meta.url), 'utf8');
const NAMES = new Map([...CATALOG.matchAll(/\bno: (\d+),\s*name: '([^']+)'/g)].map((m) => [m[1], m[2]]));

export const commandNamesIn = (text) =>
  [...text.matchAll(/명령 (\d+)/g)].map(([, no]) => {
    const name = NAMES.get(no);
    if (!name) throw new Error(`명령 ${no}의 이름을 명령 목록에서 찾지 못했다`);
    return name;
  });
