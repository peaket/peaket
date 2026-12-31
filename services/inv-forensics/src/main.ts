// inv-forensics 실행기. 계산 결과를 JSON 한 줄로 낸다. 저장과 ops_event는 부르는 쪽(ops-svc 조사 모듈, inv-ingest 파기 작업)이 한다.
// 정본: docs/features/forensic-replay.md §3.2·§3.3·§6.7.2·§6.7.3. 실행 명령은 다음과 같다.
//   snapshot         --event <회차> --version <판> --frozen-at <ISO> [--range-from <ISO>] [--prev-hash <해시>] [--late]
//   reduced-snapshot --event <회차> --version <판> --original-hash <해시> --frozen-at <ISO> [--range-from <ISO>]
//   cluster          --event <회차> --limit <1인 한도> --sale-start <ISO> --frozen-at <ISO> [--range-from <ISO>] [--snapshot-version <판>] [--rule-version <판>] [--posts <JSON 파일>]
//   trial            cluster와 같고 --thresholds <바꿀 기준값 JSON>을 더 받는다
//   rules            [--rule-version <판>]
//   freeze           --event <회차> --window-end <ISO> --now <ISO> [--progress <ISO>]
import { readFileSync } from 'node:fs';
import { computeClusters, type ClusterInput, type ExternalPost } from './cluster.js';
import { ClickHouseReader, ingestProgressAt, loadClusterInput, loadReducedTables, loadSnapshotTables } from './clickhouse.js';
import { RULE_VERSION, ruleSetOf, type RuleThresholds } from './rules.js';
import { runRuleTrial } from './rule-trial.js';
import { buildReducedSnapshot, buildSnapshot, freezeDecision } from './snapshot.js';
import { stepBaselines } from './step-baseline.js';

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const required = (name: string): string => {
  const v = arg(name);
  if (!v) throw new Error(`--${name} 값이 필요하다`);
  return v;
};
const ms = (name: string): number => {
  const t = Date.parse(required(name));
  if (!Number.isFinite(t)) throw new Error(`--${name} 시각이 ISO 8601이 아니다`);
  return t;
};
const optionalMs = (name: string): number | null => (arg(name) ? ms(name) : null);

/** 환경 값으로 ClickHouse 읽기 클라이언트를 만든다(기본 http://127.0.0.1:8123, 사용자 inv_reader) */
function reader(): ClickHouseReader {
  const baseUrl = process.env.PEAKET_CLICKHOUSE_URL ?? 'http://127.0.0.1:8123';
  return new ClickHouseReader({
    baseUrl,
    user: process.env.PEAKET_INV_READER_USER ?? 'inv_reader',
    password: process.env.PEAKET_INV_READER_PASSWORD ?? '',
  });
}

async function snapshot(): Promise<unknown> {
  const eventId = required('event');
  const frozenAt = ms('frozen-at');
  const rangeFrom = optionalMs('range-from');
  const tables = await loadSnapshotTables(reader(), { eventId, from: rangeFrom, to: frozenAt });
  return buildSnapshot({ eventId, version: Number(required('version')), frozenAt, prevHash: arg('prev-hash') ?? null, rangeFrom, late: args.includes('--late'), tables });
}

async function reducedSnapshot(): Promise<unknown> {
  const eventId = required('event');
  const frozenAt = ms('frozen-at');
  const rangeFrom = optionalMs('range-from');
  const tables = await loadReducedTables(reader(), { eventId, from: rangeFrom, to: frozenAt });
  return buildReducedSnapshot({ eventId, version: Number(required('version')), originalHash: required('original-hash'), frozenAt, rangeFrom, tables });
}

function clusterInput(): Promise<ClusterInput> {
  const postsPath = arg('posts');
  return loadClusterInput(reader(), {
    eventId: required('event'),
    // 경계는 fraud_snapshot과 같다. 판 1은 --range-from 없이 고정 시각만 준다.
    frozenAtMs: ms('frozen-at'),
    rangeFromMs: optionalMs('range-from'),
    saleStartMs: ms('sale-start'),
    limitPerPerson: Number(required('limit')),
    snapshotVersion: Number(arg('snapshot-version') ?? '1'),
    rules: ruleSetOf(arg('rule-version') ?? RULE_VERSION),
    posts: postsPath ? (JSON.parse(readFileSync(postsPath, 'utf8')) as ExternalPost[]) : [],
  });
}

async function cluster(): Promise<unknown> {
  const input = await clusterInput();
  return { ...computeClusters(input), stepBaselines: stepBaselines(input.steps, input.saleStartMs) };
}

async function trial(): Promise<unknown> {
  const changes = JSON.parse(required('thresholds')) as Partial<RuleThresholds>;
  return runRuleTrial(await clusterInput(), changes);
}

async function rules(): Promise<unknown> {
  return ruleSetOf(arg('rule-version') ?? RULE_VERSION);
}

async function freeze(): Promise<unknown> {
  const eventId = required('event');
  const progress = optionalMs('progress') ?? (await ingestProgressAt(reader(), { eventId }));
  return freezeDecision({ windowEndsAt: ms('window-end'), now: ms('now'), ingestProgressAt: progress });
}

const COMMANDS: Readonly<Record<string, () => Promise<unknown>>> = { snapshot, 'reduced-snapshot': reducedSnapshot, cluster, trial, rules, freeze };

async function main(): Promise<void> {
  const run = Object.hasOwn(COMMANDS, args[0] ?? '') ? COMMANDS[args[0]!] : undefined;
  if (!run) throw new Error(`명령: ${Object.keys(COMMANDS).join(' | ')}`);
  process.stdout.write(`${JSON.stringify(await run())}\n`);
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
