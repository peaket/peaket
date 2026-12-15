// 로케일 접두 화면의 경로 파일이 한국어 경로와 맞는가(NFR-024, ADR-0461)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localeRouteFiles } from './locale-routes.mjs';

test('NFR-024 ROUTE ① 로케일 경로 파일은 만든 그대로다(고칠 때는 locale-routes.mjs --write)', () => {
  const files = [...localeRouteFiles()];
  assert.ok(files.length > 30);
  for (const [file, text] of files) assert.equal(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), text, file);
});
