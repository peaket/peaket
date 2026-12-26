// 화면 배선을 원본 글로 확인하는 시험들이 함께 쓰는 파일 찾기. 운영 빌드에 실리는 폴더를 한곳에서 정해, 폴더가 바뀌면 여기만 고친다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';

/** 운영 빌드의 화면(받기 화면과 재생 화면)과 그 진입점 */
export const OPERATING_ROOTS = ['src/operating-main.tsx', 'src/pages/operating', 'src/widgets/replay-viewer/ui', 'src/widgets/replay-viewer/model/use-candidate-worker.ts'];
/** 화면·재생 모델·Worker까지 */
export const REPLAY_ROOTS = ['src/operating-main.tsx', 'src/pages/operating', 'src/widgets/replay-viewer', 'src/entities/replay'];

/** roots 아래 .ts·.tsx 파일의 절대 경로(/ 구분). 없는 root는 실패한다: 폴더를 옮기고 여기를 고치지 않아 시험이 조용히 비는 일을 막는다 */
export function sourceFiles(roots) {
  return roots.flatMap((root) => {
    const path = resolve(process.cwd(), root);
    assert.ok(existsSync(path), `${root}가 없다`);
    if (/\.tsx?$/.test(root)) return [path.replaceAll('\\', '/')];
    const files = readdirSync(path, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
    assert.ok(files.length > 0, `${root}에 원본이 없다`);
    return files.map((f) => resolve(path, f).replaceAll('\\', '/'));
  });
}

/** 이름이 name인 원본 하나를 읽는다. 없거나 둘 이상이면 실패한다 */
export function readSource(name, roots = ['src']) {
  const found = sourceFiles(roots).filter((f) => basename(f) === name);
  assert.equal(found.length, 1, `${name}이 ${found.length}개다`);
  return readFileSync(found[0], 'utf8');
}
