#!/usr/bin/env node
// 로컬 개발 서버의 T-30분 점검에서 한 항목을 일부러 실패로 만들어 '진행 불가(No-Go)'를 본다(SCR-029, C-T25, XO-T14). 로컬 전용이다.
// 로컬은 필수 항목이 늘 통과해 진행 불가를 만들 수 없었다. 실제 저장소는 건드리지 않고 점검이 읽는 값만 바꾼다(dev-readiness.mjs).
// 쓰는 법(로컬 서버 폴더에서): node tools/local/dev-nogo.mjs [항목 | off]   적지 않으면 지금 상태와 항목 이름을 보인다
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READINESS_FAULTS } from './dev-readiness.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const faultsFileOf = (serverRoot) => join(serverRoot, '.cache', 'peaket-dev', 'readiness-faults.json');

/** 실패로 만들 항목. 파일이 없으면 비었다 */
export const readFaults = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);

/** @param {string} choice 항목 이름이나 off. 모르는 이름이면 던진다 */
export function setFault(file, choice) {
  if (choice !== 'off' && !Object.hasOwn(READINESS_FAULTS, choice)) throw new Error(`모르는 항목입니다: ${choice}. 쓸 수 있는 것: ${Object.keys(READINESS_FAULTS).join(', ')}, off`);
  const faults = choice === 'off' ? [] : [choice];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(faults));
  return faults;
}

function main() {
  const file = faultsFileOf(REPO);
  const [choice] = process.argv.slice(2);
  const faults = choice === undefined ? readFaults(file) : setFault(file, choice);
  console.log(faults.length === 0 ? '모든 점검을 실제로 잽니다.' : `실패로 낸 점검: ${faults.map((f) => READINESS_FAULTS[f].title).join(', ')}`);
  if (choice === undefined) for (const [name, { title }] of Object.entries(READINESS_FAULTS)) console.log(`  ${name.padEnd(12)} ${title}`);
  else console.log('30초쯤 뒤 관제 대시보드의 점검을 새로 읽으면 바뀝니다.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
