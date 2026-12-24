// 정산·정산 계좌 화면의 브라우저 저장소 검사(docs/security/asvs/settlement.md v5.0.0-14.3.3).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const PAGES = join(import.meta.dirname, '..');
const sources = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));

test('[ASVS v5.0.0-14.3.3] 정산 화면과 정산 계좌를 다루는 설정 화면은 브라우저 저장소에 아무것도 쓰지 않는다', () => {
  const settlement = sources(join(PAGES, 'settlement'));
  const account = sources(join(PAGES, 'partner-settings')).filter((f) => /accountNumber|payout-account/.test(readFileSync(f, 'utf8')));
  assert.ok(settlement.length > 0 && account.length > 0, '볼 화면 파일이 없다');
  for (const file of [...settlement, ...account]) {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|indexedDB)\b|document\.cookie/, file);
  }
});
