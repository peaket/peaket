// seats 설정과 좌석맵 랩 설정이 seats/ 폴더의 시나리오 파일을 나눠 집는지(CIFIX-3 계획 2.7, F081-11 재현).
// PR #79 seats 잡이 좌석맵 랩(lab.spec.mjs)까지 집어 랩의 포트 4131 서버 없이 `ERR_CONNECTION_REFUSED`로 실패했다.
// 랩 서버(4131)는 playwright.seatmap-lab.config.mjs만 띄우고, seats 설정은 4130만 띄운다. 그래서 두 설정의
// testDir·testMatch·testIgnore를 그 폴더의 실제 파일 이름에 대 본다(Playwright를 띄우지 않는다).
// 시험 담당(claude-lane1-CIFIX3-test)이 구현 전에 썼다(ADR-0372).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Playwright 기본 testMatch(설정에 없을 때)
const DEFAULT_MATCH = '**/*.@(spec|test).?(c|m)[jt]s?(x)';

async function load(file) {
  const mod = await import(pathToFileURL(join(HERE, file)).href);
  return { config: mod.default, configDir: HERE };
}

/** 폴더 아래 모든 파일(node_modules 빼고) */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name === 'node_modules') return [];
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

/** Playwright의 파일 대조(정규식은 절대 경로, 글은 testDir 기준 glob)를 흉내 낸다 */
function matcher(pattern, testDir) {
  const list = pattern === undefined ? [] : Array.isArray(pattern) ? pattern : [pattern];
  return (abs) =>
    list.some((p) => {
      const posix = abs.replaceAll('\\', '/');
      if (p instanceof RegExp) {
        p.lastIndex = 0;
        return p.test(posix);
      }
      if (typeof p === 'string') {
        const rel = relative(testDir, abs).replaceAll('\\', '/');
        return matchesGlob(rel, p) || matchesGlob(rel, `**/${p}`) || matchesGlob(posix, p);
      }
      throw new Error(`모르는 testMatch·testIgnore 꼴: ${String(p)}`);
    });
}

/** 설정이 집는 시험 파일 이름(testDir 기준, '/' 구분) */
async function picked(file) {
  const { config, configDir } = await load(file);
  assert.ok(config && typeof config === 'object', `${file}: 설정 객체가 없다`);
  assert.equal(typeof config.testDir, 'string', `${file}: testDir가 없다`);
  const testDir = resolve(configDir, config.testDir);
  const match = matcher(config.testMatch ?? DEFAULT_MATCH, testDir);
  const ignore = matcher(config.testIgnore, testDir);
  return walk(testDir)
    .filter((abs) => match(abs) && !ignore(abs))
    .map((abs) => relative(testDir, abs).replaceAll('\\', '/'))
    .sort();
}

test('CIFIX3 ② ⓐ seats 설정은 좌석맵 랩(lab.spec.mjs)을 집지 않고 s-t21.spec.mjs는 집는다', async () => {
  const files = await picked('playwright.seats.config.mjs');
  // 빈 목록 통과를 막으려고 집어야 할 시나리오가 실제로 있는지 먼저 본다
  assert.ok(files.includes('s-t21.spec.mjs'), `seats 설정이 s-t21.spec.mjs를 집지 않는다(집은 파일: ${JSON.stringify(files)})`);
  assert.ok(!files.includes('lab.spec.mjs'), `seats 설정이 좌석맵 랩 lab.spec.mjs도 집는다(집은 파일: ${JSON.stringify(files)})`);
});

test('CIFIX3 ② ⓑ seatmap-lab 설정이 집는 파일은 lab.spec.mjs 하나다', async () => {
  assert.deepEqual(await picked('playwright.seatmap-lab.config.mjs'), ['lab.spec.mjs']);
});
