// 소스 폴더 감시(dev-stack 전용). Windows의 fs.watch는 파일을 읽기만 해도(마지막으로 읽은 시각이 바뀌어) change를 낸다.
// 그래서 신호가 오면 파일 목록·수정 시각·크기를 앞의 것과 견주고, 달라졌을 때만 알린다.
// 내용은 읽지 않는다: 읽으면 그 읽기가 다시 신호를 만든다. 수정 시각만 바꾸는 touch는 바뀐 것으로 친다(손으로 다시 켜는 길).
import { readdirSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';

/** 폴더 안 모든 파일의 경로·수정 시각·크기를 한 글로 만든다 */
export function sourceSignature(dir) {
  const lines = [];
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = join(e.parentPath, e.name);
    // 목록을 읽은 뒤 지워진 파일은 없는 것으로 본다
    const s = statSync(file, { throwIfNoEntry: false });
    if (s) lines.push(`${file}\0${s.mtimeMs}\0${s.size}`);
  }
  return lines.sort().join('\n');
}

/** 파일이 정말 바뀌었을 때만 onChange를 부른다. 몰려온 신호는 quietMs 동안 조용해진 뒤 한 번으로 묶는다 */
export function watchSource(dir, onChange, { quietMs = 250 } = {}) {
  let last = sourceSignature(dir);
  let timer;
  const check = () => {
    let now;
    try {
      now = sourceSignature(dir);
    } catch {
      // 폴더가 통째로 바뀌는 중이다. 잠깐 뒤 다시 본다
      timer = setTimeout(check, 1_000);
      return;
    }
    if (now === last) return;
    last = now;
    onChange();
  };
  const w = watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(check, quietMs);
  });
  return {
    close() {
      clearTimeout(timer);
      w.close();
    },
  };
}
