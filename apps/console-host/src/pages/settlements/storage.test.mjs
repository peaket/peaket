// 관제 정산 화면의 브라우저 저장소 검사(docs/security/asvs/settlement.md v5.0.0-14.3.3).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

test('[ASVS v5.0.0-14.3.3] 관제 정산 화면은 브라우저 저장소에 아무것도 쓰지 않는다', () => {
  const files = readdirSync(import.meta.dirname, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name));
  assert.ok(files.length > 0, '볼 화면 파일이 없다');
  for (const e of files) {
    const code = readFileSync(join(e.parentPath, e.name), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|indexedDB)\b|document\.cookie/, e.name);
  }
});
