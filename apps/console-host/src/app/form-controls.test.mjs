// 입력칸의 모양 이름이 맞는지 원본에서 센다. 여러 줄 칸에 한 줄 칸의 모양(input)을 쓰면 위아래 여백이 없어 글자가 테두리에 붙고,
// 정의하지 않은 이름표(field-label)는 굵기와 간격이 없다(소유자 지적 2026-12-29).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const SRC = new URL('../', import.meta.url);
const files = readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.tsx') && !/board-/.test(f));
/** 태그 하나. 속성의 화살표 함수(=>)에서 끊지 않는다 */
const tagsOf = (source, name) => [...source.matchAll(new RegExp(`<${name}\\b(?:[^>=]|=(?!>)|=>)*>`, 'g'))].map((m) => m[0]);

test('SCR-058 ① 여러 줄 입력칸은 textarea 모양을, 이름표는 label 모양을 쓴다', () => {
  const wrong = files.flatMap((f) => {
    const source = readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8');
    const areas = tagsOf(source, 'textarea').filter((tag) => /className=(?:"|\{`)input\b/.test(tag) || !tag.includes('className='));
    return [...areas.map(() => `${f}: textarea`), ...(source.includes('field-label') ? [`${f}: field-label`] : [])];
  });
  assert.deepEqual(wrong, []);
});

test('SCR-058 ② 확인 칸과 고르기 단추는 cb·rd·sw 모양을 쓴다', () => {
  const wrong = files.flatMap((f) =>
    tagsOf(readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8'), 'input')
      .filter((tag) => /type="(?:checkbox|radio)"/.test(tag) && !/className="(?:[\w-]+ )*(?:cb|rd|sw)\b/.test(tag))
      .map((tag) => `${f}: ${tag.slice(0, 80)}`),
  );
  assert.deepEqual(wrong, []);
});

test('SCR-058 ③ 파트너 콘솔·팬 웹·스캐너·공용 부품도 여러 줄 입력칸에 한 줄 칸의 모양을 쓰지 않는다', () => {
  const ROOT = new URL('../../../../', import.meta.url);
  const wrong = ['apps/partner/src/', 'apps/web/src/', 'apps/web/queue-room/src/', 'apps/scanner/src/', 'packages/ds/src/'].flatMap((dir) =>
    readdirSync(new URL(dir, ROOT), { recursive: true })
      .filter((f) => f.endsWith('.tsx'))
      .flatMap((f) => tagsOf(readFileSync(new URL(dir + f.replaceAll('\\', '/'), ROOT), 'utf8'), 'textarea').filter((tag) => /className=(?:"|\{`)input\b/.test(tag)).map(() => dir + f)),
  );
  assert.deepEqual(wrong, []);
});
