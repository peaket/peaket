// 집중 머리 왼쪽 위의 이전 단계 이동 단추(WebShell focus backHref)를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const shell = readFileSync(new URL('../src/components/WebShell/WebShell.tsx', import.meta.url), 'utf8');

test('CMP-065 집중 머리는 backHref가 있으면 휴대폰·데스크톱 머리 모두 왼쪽에 화살표 링크를 두고, 없으면 그리지 않는다', () => {
  assert.match(shell, /backHref\?: string;/);
  assert.match(shell, /backLabel\?: string;/);
  assert.equal((shell.match(/ic-arrow-left/g) ?? []).length >= 2, true);
  assert.equal((shell.match(/href: focus\.backHref/g) ?? []).length, 2);
  assert.equal((shell.match(/focus\.backHref\s*\n\s*\? link\(/g) ?? []).length, 2);
  assert.equal((shell.match(/"aria-label": focus\.backLabel \?\? "이전 단계로 가기"/g) ?? []).length, 2);
});
