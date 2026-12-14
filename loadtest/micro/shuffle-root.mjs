#!/usr/bin/env node
// 로비 셔플의 정렬·머클 루트 계산 시간을 옛 식과 새 식으로 번갈아 잰다(ADR-0459 '인원별 여유', docs/features/queue-admission.md §2 '루트를 공시할 시간').
// 옛 식: 16진 글자 정렬 + 주 스레드의 merkleRoot. 새 식: 이어 붙인 바이트 정렬(sortPacked) + 작업 스레드(ThreadRootCalculator). Redis 읽기와 망 시간은 들지 않는다.
// 배포되는 것과 같은 빌드 산출물(dist)을 쓴다. 시간으로 판정하지 않는다. 두 식의 루트가 다르면 실패한다.
//
// 쓰는 법(저장소 뿌리에서):
//   pnpm exec turbo run build --filter=@peaket/admission-ctrl
//   node loadtest/micro/shuffle-root.mjs [--members 100000,300000,1000000] [--rounds 5]
// 결과는 표준 출력에 JSON 한 줄이다. busyRatio는 재는 동안 이 PC 전체 CPU가 바빴던 비율이다(재는 일 자신도 든다). 다른 작업이 함께 돌면 값이 길어지므로 함께 적는다.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { availableParallelism, cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values } = parseArgs({ options: { members: { type: 'string', default: '100000,300000,1000000' }, rounds: { type: 'string', default: '5' } } });
const counts = values.members.split(',').map(Number);
const rounds = Number(values.rounds);
if (!counts.every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error(`--members는 1 이상의 정수를 쉼표로 잇는다: ${values.members}`);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error(`--rounds는 1 이상의 정수다: ${values.rounds}`);

const built = async (...parts) => {
  const file = join(ROOT, ...parts);
  if (!existsSync(file)) throw new Error(`빌드 산출물이 없다: ${file}\n먼저 pnpm exec turbo run build --filter=@peaket/admission-ctrl 을 돌린다`);
  return import(pathToFileURL(file).href);
};
const { merkleRoot, sortHashes, sortPacked } = await built('packages', 'shuffle', 'dist', 'index.js');
const { ThreadRootCalculator } = await built('services', 'admission-ctrl', 'dist', 'modules', 'batch', 'adapters', 'thread-root-calculator.js');

const round1 = (ms) => Math.round(ms * 10) / 10;
const statsOf = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return { medianMs: round1(s[Math.floor(s.length / 2)]), minMs: round1(s[0]), maxMs: round1(s.at(-1)) };
};
const cpuTimes = () => cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + Object.values(times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });

function oldWay(hexes) {
  const from = performance.now();
  const sorted = sortHashes(hexes);
  const sortedAt = performance.now();
  const root = merkleRoot(sorted.map((h) => Buffer.from(h, 'hex')));
  return { sortMs: sortedAt - from, rootMs: performance.now() - sortedAt, root: root.toString('hex'), threads: 0 };
}
const calculator = new ThreadRootCalculator();
async function newWay(packed) {
  const from = performance.now();
  const sorted = sortPacked(packed);
  const sortedAt = performance.now();
  const { root, threads, fallback } = await calculator.root(sorted);
  return { sortMs: sortedAt - from, rootMs: performance.now() - sortedAt, root: root.toString('hex'), threads, fallback };
}
const summaryOf = (runs) => ({
  sort: statsOf(runs.map((r) => r.sortMs)),
  root: statsOf(runs.map((r) => r.rootMs)),
  total: statsOf(runs.map((r) => r.sortMs + r.rootMs)),
  threads: [...new Set(runs.map((r) => r.threads))],
  fallbacks: runs.filter((r) => r.fallback).map((r) => r.fallback),
});

const results = [];
for (const members of counts) {
  const digests = Array.from({ length: members }, (_, i) => createHash('sha256').update(`member-${i}`).digest());
  const packed = new Uint8Array(Buffer.concat(digests));
  const hexes = digests.map((d) => d.toString('hex'));
  // 첫 바퀴는 엔진이 데워지는 시간이라 버린다
  oldWay(hexes);
  await newWay(packed);
  const before = cpuTimes();
  const runs = { old: [], new: [] };
  for (let i = 0; i < rounds; i++) {
    // 앞뒤 차례를 바퀴마다 바꿔 한쪽이 늘 먼저 도는 치우침을 없앤다
    for (const way of i % 2 === 0 ? ['old', 'new'] : ['new', 'old']) runs[way].push(way === 'old' ? oldWay(hexes) : await newWay(packed));
  }
  const after = cpuTimes();
  const roots = new Set([...runs.old, ...runs.new].map((r) => r.root));
  if (roots.size !== 1) throw new Error(`${members}명의 루트가 식마다 다르다: ${[...roots].join(', ')}`);
  results.push({ members, root: [...roots][0], busyRatio: Math.round((1 - (after.idle - before.idle) / (after.all - before.all)) * 100) / 100, old: summaryOf(runs.old), new: summaryOf(runs.new) });
}
console.log(JSON.stringify({ tool: 'shuffle-root', at: new Date().toISOString(), node: process.version, cpu: cpus()[0]?.model.trim(), cores: availableParallelism(), rounds, results }));
