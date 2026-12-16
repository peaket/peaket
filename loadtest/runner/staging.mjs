// 측정 실행 도구가 노드(파드)에 넘길 입력 파일을 임시 폴더에 준비하는 작은 도우미(F-08-4 하위 경로 `out/prep.ndjson` 고침).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 임시 폴더 `stage` 아래 `name`(하위 경로 가능)에 `content`를 쓴다. 부모 폴더가 없으면 만든다.
 * @param {string} stage
 * @param {string} name
 * @param {string} content
 * @returns {string} 쓴 파일의 절대 경로
 */
export function writeStagedFile(stage, name, content) {
  const file = join(stage, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}
