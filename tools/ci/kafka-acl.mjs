#!/usr/bin/env node
// 서비스 코드가 실제로 읽고 쓰는 Kafka 토픽·소비자 그룹을 원본에서 뽑아 권한 선언과 견준다(FIX-kafka-acl-2026-12-24, 최소 권한 ASVS 13.2.2).
//   선언 ① deploy/data/peaket-data.yaml mskIam.workloads(원천) ② infra/modules/msk-iam(iam-plan.json·main.tf·outputs.tf, ①에서 만드는 생성물)
// 코드에 있는데 선언에 없으면 운영에서 그 소비자·생산자가 권한 거부로 멈춘다. 선언에만 있으면 쓰지 않는 권한이다: KNOWN_UNUSED에 까닭과 함께 적은 것만 받는다.
// 쓰는 법: node tools/ci/kafka-acl.mjs            (견준다. 어긋나면 1)
//          node tools/ci/kafka-acl.mjs --usage    (코드에서 뽑은 것을 찍는다)
//          node tools/ci/kafka-acl.mjs --write    (infra/modules/msk-iam 세 파일을 다시 만든다)
// 뽑는 법(글자로 읽는다. 형을 풀지 않는다):
//   읽기  runKeyedConsumer·runBatchWorker를 부르는 파일의 `topics:` 식에 든 상수(갈림 식은 둘 다)와 startServiceControlSync·startRelayControlSync·kafkaBroadcastSource
//   그룹  `peaket.….${env}` 꼴의 그룹 이름 함수와, 방송형 소비의 `<서비스>-<pod>.<토픽>`
//   쓰기  `{ topic: X, key|messages|message|record: … }` 꼴의 메시지와 WRITES에 적은 것
//   클러스터  Kafka에 붙는 자리의 브로커 식을 환경 값 이름까지 거슬러 올라가 토픽의 클러스터와 견준다(clusterProblems)
//   원본에 나오는 토픽 이름이 읽기도 쓰기도 아니면 실패한다(MENTIONS에 까닭을 적거나 뽑는 법을 고친다). 새 토픽이 조용히 빠지지 않게 한다
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = 'deploy/data/peaket-data.yaml';
const MODULE = 'infra/modules/msk-iam';

/** Kafka를 쓰는 서비스. 여기 없는 서비스 원본에 Kafka 클라이언트가 나오면 실패한다(NO_KAFKA에 까닭을 적는다) */
export const SERVICES = ['admission-ctrl', 'analytics-ingest', 'core-svc', 'identity-svc', 'inv-ingest', 'ops-rt', 'ops-svc', 'payment-svc', 'purchase-svc', 'queue-svc', 'realtime-gw', 'rt-pulse', 'ticket-svc', 'trust-reassess', 'trust-svc'];
export const NO_KAFKA = { bundle: '운영에 배포하지 않는 합본 측정 무대다' };

/** 글자로 뽑지 못하는 쓰기: 토픽을 변수로 넘겨 보낸다. evidence 글자가 그 파일에 없으면 실패한다 */
const WRITES = [{ service: 'rt-pulse', file: 'src/pulse.ts', constant: 'PULSE_TOPICS', evidence: 'transport.send(' }];

/** 읽지도 쓰지도 않는데 이름이 나오는 자리 */
const MENTIONS = {
  'analytics-ingest': { 'investigation.requests': '읽지 않는 토픽 목록(NEVER_TOPICS)', 'telemetry.behavior': '읽지 않는 토픽 목록(NEVER_TOPICS)', 'telemetry.rum': '읽지 않는 토픽 목록(NEVER_TOPICS)' },
  'ops-svc': { 'telemetry.purchase': '실시간 표의 신선도를 셀 토픽 이름(ClickHouse에서 읽는다)' },
};

/** 선언에는 있지만 코드가 쓰지 않는 권한. 지우는 일은 따로 정한다 */
const MIXED = '읽기와 쓰기를 한 문장에 묶어 함께 열렸다';
export const KNOWN_UNUSED = {
  'analytics-ingest 읽기 identity.accounts-merged': '작업자가 읽지 않는다(TRADE_TOPICS에 없다)',
  'inv-ingest 그룹 inv-ingest': 'docs/infra.md의 옛 이름이다. 코드는 peaket.inv-ingest.<env>다',
  'queue-svc 쓰기 동작 identity.accounts-withdrawn': MIXED,
  'queue-svc 쓰기 동작 trade.purchase-sessions': MIXED,
  'queue-svc 쓰기 동작 trade.seats': MIXED,
  'queue-svc 읽기 동작 support.cases-requested': MIXED,
  'queue-svc 읽기 동작 telemetry.queue': MIXED,
  'trust-reassess 쓰기 동작 telemetry.behavior': MIXED,
  'trust-reassess 읽기 동작 telemetry.trust-candidates': MIXED,
  'trust-svc 쓰기 동작 telemetry.trust-candidates': MIXED,
  'trust-svc 읽기 동작 telemetry.behavior': MIXED,
  'trust-svc 읽기 동작 telemetry.trust-verdicts': MIXED,
};

/** 공용 패키지의 상수(packages/platform/src/outbox.ts CONTROL_TOPICS, erasure.ts DATA_ERASED_TOPIC) */
const PLATFORM = { 'CONTROL_TOPICS.settings': ['control.settings'], 'CONTROL_TOPICS.sessionsTerminated': ['control.sessions-terminated'], DATA_ERASED_TOPIC: ['audit.data-erased'] };

const TOPIC = /^(?:trade|identity|control|telemetry|audit|support|ops|investigation)\.[a-z][a-z-]*$/;
export const clusterOf = (topic) => (/^(?:telemetry|investigation)\./.test(topic) ? 'telemetry' : 'trade-control');
const uniq = (xs) => [...new Set(xs)].sort();

/** 주석을 지운다(글자 안의 //는 남긴다) */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{(,])\/\/[^\n]*/g, '$1');

/** from 자리의 식을 같은 깊이의 쉼표나 닫는 괄호까지 읽는다 */
function expressionAt(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) return text.slice(from, i);
      depth--;
    } else if ((c === ',' || c === ';') && depth === 0) return text.slice(from, i);
  }
  return text.slice(from);
}

function filesOf(root, service) {
  const src = join(root, 'services', service, 'src');
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .sort()
    .map((f) => ({ path: `src/${f}`, text: code(readFileSync(join(src, f), 'utf8')) }));
}

/** 상수 이름 → [파일, 식] 목록 */
function constantsOf(files) {
  const out = new Map();
  for (const f of files) {
    for (const m of f.text.matchAll(/\bconst ([A-Z][A-Z0-9_]*)(?:: [^=\n]+)? = /g)) {
      const at = m.index + m[0].length;
      out.set(m[1], [...(out.get(m[1]) ?? []), { path: f.path, expr: expressionAt(f.text, at) }]);
    }
  }
  return out;
}

/** 식에 든 토픽 이름들. 상수는 같은 파일의 것이 먼저고, 없으면 그 서비스의 것을 모두 본다 */
function topicsIn(expr, path, constants, seen = new Set()) {
  const out = [];
  for (const m of expr.matchAll(/'([^'\n]+)'/g)) if (TOPIC.test(m[1])) out.push(m[1]);
  const bare = expr.replace(/'[^'\n]*'/g, "''");
  for (const [name, topics] of Object.entries(PLATFORM)) if (bare.includes(name)) out.push(...topics);
  for (const m of bare.matchAll(/(?<!\w)(?<!(?<!\.\.)\.)[A-Z][A-Z0-9_]*\b/g)) {
    if (seen.has(m[0])) continue;
    const defs = constants.get(m[0]) ?? [];
    const own = defs.filter((d) => d.path === path);
    for (const d of own.length > 0 ? own : defs) out.push(...topicsIn(d.expr, d.path, constants, new Set([...seen, m[0]])));
  }
  return uniq(out);
}

/** 파일이 도는 배포 단위. 릴레이·봇 표본 적재·웹훅 발송은 서비스와 다른 파드이고 다른 역할이다 */
const WEBHOOK_DISPATCHER = 'core-webhook-dispatcher';
const workloadOf = (service, path) => {
  if (/^src\/bot-sample/.test(path)) return 'ops-svc-bot-sample';
  if (/^src\/webhook-dispatcher\//.test(path)) return WEBHOOK_DISPATCHER;
  return /^src\/relay/.test(path) ? `${service}-outbox-relay` : service;
};

/**
 * 코드가 쓰는 권한: 배포 단위 → { reads, writes, groups }. problems는 뽑는 법이 모르는 것들이다
 * @returns {{ usage: Map<string, { reads: string[]; writes: string[]; groups: string[] }>, problems: string[], backfillGroups: string[] }}
 */
export function kafkaUsage(root = ROOT, services = SERVICES) {
  const usage = new Map();
  const problems = [];
  const backfillGroups = [];
  // 토픽 이름과 같은 꼴의 다른 이름(주입 토큰 'support.inquiry-store' 등)을 가르는 기준은 계약의 채널 목록이다
  const channels = new Set(Object.keys(parse(readFileSync(join(root, 'docs/api/asyncapi.yaml'), 'utf8')).channels));
  const add = (workload, kind, values) => {
    const u = usage.get(workload) ?? { reads: [], writes: [], groups: [] };
    u[kind] = uniq([...u[kind], ...values]);
    usage.set(workload, u);
  };
  for (const service of services) {
    const files = filesOf(root, service);
    const constants = constantsOf(files);
    const hasRelay = files.some((f) => f.path === 'src/relay.ts');
    const read = new Set();
    const written = new Set();
    /** 거래·제어 토픽은 Outbox에 적고 릴레이가 보낸다. 릴레이가 없는 서비스와 텔레메트리는 파드가 바로 보낸다 */
    const writes = (topics) => {
      for (const t of topics) {
        written.add(t);
        add(hasRelay && clusterOf(t) === 'trade-control' ? `${service}-outbox-relay` : service, 'writes', [t]);
      }
    };
    for (const f of files) {
      const workload = workloadOf(service, f.path);
      const starts = (x) => /\b(?:runKeyedConsumer|runBatchWorker)(?:<[^>(]*>)?\(/.test(x.text);
      // 설정을 따로 만들어 넘기는 소비자(ops-svc 봇 표본)는 groupId와 topics가 함께 있는 파일에서 읽는다
      const configures = (x) => /\bgroupId[:,]/.test(x.text) && /\btopics: /.test(x.text);
      if (configures(f) || (starts(f) && !files.some((x) => configures(x) && workloadOf(service, x.path) === workload))) {
        const sites = [...f.text.matchAll(/\btopics: /g)];
        const topics = sites.flatMap((m) => topicsIn(expressionAt(f.text, m.index + m[0].length), f.path, constants));
        if (topics.length === 0) problems.push(`${service}/${f.path}: 소비자의 topics를 읽지 못했다`);
        for (const t of topics) read.add(t);
        add(workload, 'reads', topics);
      }
      // 그룹 이름 함수는 정한 파일이 아니라 쓰는 파일의 배포 단위에 붙는다
      for (const m of f.text.matchAll(/\bconst (\w+) = \(env[^)]*\)(?:: string)? =>/g)) {
        const templates = [...expressionAt(f.text, m.index + m[0].length).matchAll(/`(peaket\.[^`]*)`/g)].map((x) => x[1].replaceAll('${env}', '<env>'));
        if (templates.length === 0) continue;
        const users = files.filter((x) => new RegExp(`\\b${m[1]}\\(`).test(x.text));
        if (users.length === 0) problems.push(`${service}/${f.path}: 그룹 ${m[1]}을 부르는 곳이 없다`);
        for (const t of templates) {
          if (t.includes('${')) backfillGroups.push(t.replace(/\$\{\w+\}/, '<tag>'));
          else for (const u of users) add(workloadOf(service, u.path), 'groups', [t]);
        }
      }
      const broadcast = (topics) => {
        for (const t of topics) read.add(t);
        add(workload, 'reads', topics);
        // 방송형 그룹은 서비스 뼈대에 준 이름으로 시작한다. 웹훅 발송 파드는 제 이름으로 뜬다
        const name = workload === WEBHOOK_DISPATCHER ? workload : service;
        add(workload, 'groups', topics.map((t) => `${name}-<pod>.${t}`));
      };
      const sync = /(?<!function )\bstartServiceControlSync\(/.exec(f.text);
      if (sync) broadcast(/sessions: false/.test(expressionAt(f.text, sync.index + sync[0].length - 1)) ? ['control.settings'] : ['control.settings', 'control.sessions-terminated']);
      // 릴레이는 공용 도우미로 설정 토픽만 읽는다(packages/platform/src/relay-control-sync.ts)
      if (/\bstartRelayControlSync\(/.test(f.text)) broadcast(['control.settings']);
      if (/\bkafkaBroadcastSource\(/.test(f.text)) {
        if (!/sessions: false/.test(f.text)) problems.push(`${service}/${f.path}: 방송형 소비가 읽는 토픽을 모른다`);
        broadcast(['control.settings']);
      }
      for (const m of f.text.matchAll(/\btopic: ([\w.']+(?:-[\w']+)*),\s*(?:key|messages|message|record)\b/g)) {
        // 형 선언(typeof X)은 값이 아니다
        writes(topicsIn(m[1], f.path, constants));
      }
      // 파기 기록은 공용 도우미가 Outbox에 적는다(ADR-0555)
      if (/\b(?:recordErasure|eraseAndRecord)\(/.test(f.text)) writes(PLATFORM.DATA_ERASED_TOPIC);
    }
    for (const w of WRITES.filter((x) => x.service === service)) {
      const f = files.find((x) => x.path === w.file);
      const def = constants.get(w.constant)?.find((d) => d.path === w.file);
      if (!f?.text.includes(w.evidence) || !def) problems.push(`${service}/${w.file}: ${w.constant}를 보내는 자리가 바뀌었다`);
      else writes(topicsIn(def.expr, w.file, constants));
    }
    const mentioned = uniq(files.flatMap((f) => topicsIn(f.text, f.path, new Map()))).filter((t) => channels.has(t));
    const known = MENTIONS[service] ?? {};
    for (const t of mentioned) if (!read.has(t) && !written.has(t) && !(t in known)) problems.push(`${service}: 토픽 ${t}이 원본에 있는데 읽는지 쓰는지 모른다`);
    for (const t of Object.keys(known)) if (!mentioned.includes(t) || read.has(t) || written.has(t)) problems.push(`${service}: MENTIONS의 ${t}이 이제 맞지 않는다`);
  }
  return { usage, problems, backfillGroups: uniq(backfillGroups) };
}

/** 환경 값 이름 → 클러스터(docs/streaming.md §2.6, ADR-0249 결정 4) */
const BROKER_ENVS = [['PEAKET_TELEMETRY_KAFKA_BROKERS', 'telemetry'], ['PEAKET_KAFKA_BROKERS', 'trade-control']];
/** 공용 패키지의 설정 함수가 읽는 클러스터(packages/platform telemetry-sink.ts·relay-process.ts) */
const PLATFORM_BROKERS = { telemetryKafkaFromEnv: 'telemetry', loadOutboxRelayProcessConfig: 'trade-control', controlSyncConfigFromEnv: 'trade-control' };

/**
 * 코드가 실제로 붙는 클러스터가 토픽의 클러스터(asyncapi servers)와 같은지 본다. 브로커 식을 환경 값 이름까지 글자로 거슬러 올라간다.
 *   소비자  그 소비자가 읽는 토픽이 모두 붙은 클러스터의 것이어야 한다
 *   생산자  파드가 바로 보내는 토픽의 클러스터마다 생산자가 있고, 보낼 토픽이 없는 클러스터의 생산자는 없어야 한다(릴레이는 거래·제어만)
 * @returns {string[]} 어긋난 자리(거슬러 올라가지 못한 자리도 알린다)
 */
export function clusterProblems(root = ROOT, services = SERVICES) {
  const problems = [];
  const { usage } = kafkaUsage(root, services);
  const servers = Object.entries(parse(readFileSync(join(root, 'docs/api/asyncapi.yaml'), 'utf8')).channels);
  for (const [topic, c] of servers) {
    const refs = (c.servers ?? []).map((s) => s.$ref);
    const want = clusterOf(topic) === 'telemetry' ? '#/servers/kafka-telemetry' : '#/servers/kafka-trade';
    if (TOPIC.test(topic) && refs.some((x) => x.includes('kafka')) && !refs.includes(want)) problems.push(`asyncapi: ${topic}의 servers가 ${clusterOf(topic)}가 아니다`);
  }
  for (const service of services) {
    const files = filesOf(root, service);
    const constants = constantsOf(files);
    const envCluster = (text) => BROKER_ENVS.find(([name]) => text.includes(name))?.[1];
    const viaFunction = (name) => {
      if (name in PLATFORM_BROKERS) return [PLATFORM_BROKERS[name]];
      for (const f of files) {
        const at = f.text.search(new RegExp(`\\bfunction ${name}\\(`));
        if (at >= 0) return [envCluster(f.text.slice(at).split(/\n(?:export |async function |function )/)[0])];
      }
      return [undefined];
    };
    /** 브로커 식 → 클러스터들. 모르면 undefined가 든다 */
    const resolveBrokers = (expr, f, at, seen = new Set()) => {
      const e = expr.trim();
      if (envCluster(e)) return [envCluster(e)];
      const [, base, prop] = /^(?:(\w+)\.)?(\w+)$/.exec(e) ?? [];
      if (!prop || seen.has(`${f.path} ${e}`)) return prop ? [] : [undefined];
      const next = new Set([...seen, `${f.path} ${e}`]);
      const before = f.text.slice(0, at);
      if (!base) {
        const held = [...before.matchAll(new RegExp(`\\bconst \\{[^}]*\\b${prop}\\b[^}]*\\} = ([\\w.]+);`, 'g'))].at(-1);
        if (held) return resolveBrokers(`${held[1]}.${prop}`, f, held.index, next);
        const own = [...before.matchAll(new RegExp(`\\bconst ${prop}(?:: [^=\\n]+)? = `, 'g'))].at(-1);
        return own ? resolveBrokers(envCluster(expressionAt(f.text, own.index + own[0].length)) ? expressionAt(f.text, own.index + own[0].length) : '?', f, own.index, next) : [undefined];
      }
      const made = [...f.text.matchAll(new RegExp(`\\bconst ${base} = (\\w+)\\(`, 'g'))].at(-1);
      if (made && (made[1] in PLATFORM_BROKERS || /FromEnv$/.test(made[1]))) return viaFunction(made[1]);
      // 받은 값(o.brokers·c.brokers): 같은 배포 단위에서 그 칸에 넣는 식을 모두 본다
      const out = [];
      for (const g of files.filter((x) => workloadOf(service, x.path) === workloadOf(service, f.path))) {
        for (const m of g.text.matchAll(new RegExp(`\\b${prop}: (?!string|readonly)`, 'g'))) {
          const v = expressionAt(g.text, m.index + m[0].length);
          if (v.trim() !== e || g.path !== f.path) out.push(...resolveBrokers(v, g, m.index, next));
        }
      }
      return out;
    };
    const producers = new Map();
    for (const f of files) {
      const workload = workloadOf(service, f.path);
      for (const m of f.text.matchAll(/(?<!function )\b(createKafkaProducer|createKafkaAdmin|runKeyedConsumer|runBatchWorker)(?:<[^>(]*>)?\(/g)) {
        const from = m.index + m[0].length;
        let args = expressionAt(f.text, from);
        for (const s of args.matchAll(/\.\.\.(\w+)\b/g)) {
          const def = new RegExp(`\\bconst ${s[1]} = `).exec(f.text);
          if (def) args += `,${expressionAt(f.text, def.index + def[0].length)}`;
        }
        const b = /\b(\w*[bB]rokers): /.exec(args);
        const expr = b ? expressionAt(args, b.index + b[0].length) : /\bbrokers\b/.test(args) ? 'brokers' : undefined;
        const clusters = expr === undefined ? [undefined] : uniq(resolveBrokers(expr, f, from).map((x) => x ?? '?'));
        const where = `${service}/${f.path} ${m[1]}`;
        if (clusters.length !== 1 || clusters[0] === undefined || clusters[0] === '?') {
          problems.push(`${where}: 붙는 클러스터를 모른다(${expr ?? '브로커 식 없음'} → ${clusters.join(', ')})`);
          continue;
        }
        if (m[1].startsWith('createKafka')) {
          if (m[1] === 'createKafkaProducer') producers.set(workload, uniq([...(producers.get(workload) ?? []), clusters[0]]));
          else if (!usage.get(workload)?.writes.some((t) => clusterOf(t) === clusters[0])) problems.push(`${where}: ${clusters[0]}에 붙는데 그 클러스터의 토픽을 쓰지 않는다`);
          continue;
        }
        const t = /\btopics: /.exec(args);
        const configured = files.find((x) => workloadOf(service, x.path) === workload && /\bgroupId[:,]/.test(x.text) && /\btopics: /.test(x.text));
        const src = t ? { text: args, at: t, path: f.path } : configured && { text: configured.text, at: /\btopics: /.exec(configured.text), path: configured.path };
        const topics = src ? topicsIn(expressionAt(src.text, src.at.index + src.at[0].length), src.path, constants) : [];
        if (topics.length === 0) problems.push(`${where}: 읽는 토픽을 모른다`);
        for (const topic of topics) if (clusterOf(topic) !== clusters[0]) problems.push(`${where}: ${topic}은 ${clusterOf(topic)} 토픽인데 ${clusters[0]}에 붙는다`);
      }
    }
    for (const workload of new Set([service, `${service}-outbox-relay`, ...producers.keys()])) {
      const want = uniq((usage.get(workload)?.writes ?? []).map(clusterOf));
      const have = producers.get(workload) ?? [];
      for (const c of want) if (!have.includes(c)) problems.push(`${workload} 생산자: ${c} 토픽을 쓰는데 그 클러스터에 붙는 생산자가 없다`);
      for (const c of have) if (!want.includes(c)) problems.push(`${workload} 생산자: ${c}에 붙는데 그 클러스터의 토픽을 쓰지 않는다`);
    }
  }
  return uniq(problems);
}

/** 목록에 없는 서비스가 Kafka 클라이언트를 쓰면 그 이름을 돌려준다 */
export function unlistedServices(root = ROOT) {
  return readdirSync(join(root, 'services'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !SERVICES.includes(d.name) && !(d.name in NO_KAFKA))
    .map((d) => d.name)
    .filter((name) => {
      try {
        return filesOf(root, name).some((f) => /stream-worker'|createKafka(?:Producer|Consumer)|kafka-javascript|start(?:Service|Relay)ControlSync/.test(f.text));
      } catch {
        return false;
      }
    });
}

export const loadWorkloads = (root = ROOT) => parse(readFileSync(join(root, DATA), 'utf8')).mskIam.workloads;

/** 코드가 쓰는데 선언에 없는 것(missing)과 선언에만 있는 것(unused). '배포 단위 종류 이름' 글자다 */
export function compareAcl(usage, workloads) {
  const byName = new Map(workloads.map((w) => [w.name, w]));
  const missing = [];
  const unused = [];
  for (const [name, u] of usage) {
    const w = byName.get(name);
    if (!w) {
      missing.push(`${name} 배포 단위`);
      continue;
    }
    /** 그 자원을 담은 권한 문장이 그 동작을 모두 주는가 */
    const allowed = (resource, actions) => w.mskRole.permissions.some((p) => p.resources.includes(resource) && actions.every((a) => p.actions.includes(`kafka-cluster:${a}`)));
    for (const [kind, declared, actions] of [
      ['읽기', w.readTopics, ['Connect', 'DescribeTopic', 'ReadData']],
      ['쓰기', w.writeTopics, ['Connect', 'DescribeTopic', 'WriteData', 'WriteDataIdempotently']],
    ]) {
      const used = kind === '읽기' ? u.reads : u.writes;
      for (const t of used) {
        if (!declared.includes(t)) missing.push(`${name} ${kind} ${t}`);
        else if (!allowed(`topic:${t}`, actions) || !allowed(`cluster:${clusterOf(t)}`, actions)) missing.push(`${name} ${kind} ${t} 동작`);
      }
      for (const t of declared) if (!used.includes(t)) unused.push(`${name} ${kind} ${t}`);
    }
    for (const g of u.groups) {
      if (!w.consumerGroups.includes(g)) missing.push(`${name} 그룹 ${g}`);
      // 그룹에 들어가려면 AlterGroup이 있어야 한다(Kafka의 READ GROUP에 해당한다)
      else if (!allowed(`group:${g}`, ['DescribeGroup', 'AlterGroup'])) missing.push(`${name} 그룹 ${g} 동작`);
    }
    // 읽기만 하는 토픽에 쓰기 동작이, 쓰기만 하는 토픽에 읽기 동작이 함께 열린 문장
    for (const p of w.mskRole.permissions) {
      for (const t of p.resources.filter((x) => x.startsWith('topic:')).map((x) => x.slice(6))) {
        if (p.actions.includes('kafka-cluster:WriteData') && !w.writeTopics.includes(t)) unused.push(`${name} 쓰기 동작 ${t}`);
        if (p.actions.includes('kafka-cluster:ReadData') && !w.readTopics.includes(t)) unused.push(`${name} 읽기 동작 ${t}`);
      }
    }
    for (const g of w.consumerGroups) if (!u.groups.includes(g)) unused.push(`${name} 그룹 ${g}`);
  }
  // 우리 원본이 아닌 배포 단위(Schema Registry)는 견주지 않는다
  for (const w of workloads) if (!usage.has(w.name) && w.kind !== 'registry') unused.push(`${w.name} 배포 단위`);
  return { missing: missing.sort(), unused: unused.sort() };
}

/** AWS가 정한 동작별 자원 종류(MSK 개발자 안내서 'Semantics of IAM authorization policy actions and resources', 2026-12-25 확인). 다른 종류에 주면 효력이 없다 */
export const ACTION_RESOURCE = { Connect: 'cluster', WriteDataIdempotently: 'cluster', DescribeCluster: 'cluster', DescribeTopic: 'topic', ReadData: 'topic', WriteData: 'topic', DescribeGroup: 'group', AlterGroup: 'group' };

/**
 * 만든 main.tf의 정책을 문장마다 읽어, 코드가 쓰는 토픽·그룹에 필요한 동작이 맞는 자원에 있는지와 쓰지 않는 클러스터 권한이 없는지 본다.
 * 생산자는 모두 멱등이다(packages/platform kafka-config.ts enable.idempotence). 그래서 쓰는 클러스터마다 WriteDataIdempotently가 있어야 한다.
 */
export function policyProblems(main, usage) {
  const problems = [];
  for (const p of main.matchAll(/resource "aws_iam_policy" "(\w+)_msk" \{([\s\S]*?)\n\}/g)) {
    const name = [...usage.keys()].find((n) => snake(n) === p[1]);
    /** '클러스터 종류 이름 동작' */
    const granted = new Set();
    for (const s of p[2].matchAll(/Action = \[([^\]]*)\]\s+Resource = \[([\s\S]*?)\n {8}\]/g)) {
      const actions = [...s[1].matchAll(/"kafka-cluster:(\w+)"/g)].map((m) => m[1]);
      for (const a of s[2].matchAll(/:(cluster|topic|group)\/\$\{var\.cluster_names\["([\w-]+)"\]\}\/\*(?:\/([^"\n]+))?"/g)) {
        for (const action of actions) {
          if (ACTION_RESOURCE[action] !== a[1]) problems.push(`${name ?? p[1]} ${a[2]}: kafka-cluster:${action}는 ${a[1]} 자원에 줄 수 없다(${ACTION_RESOURCE[action] ?? '모르는 동작'})`);
          else granted.add(`${a[2]} ${a[1]} ${(a[3] ?? '').replaceAll('${var.environment}', '<env>').replace(/-\*\.control\./, '-<pod>.control.')} ${action}`);
        }
      }
    }
    // 우리 원본이 아닌 Schema Registry는 자원 종류만 본다
    if (name === undefined) continue;
    const u = usage.get(name);
    const clusters = uniq([...u.reads, ...u.writes].map(clusterOf));
    for (const c of ['trade-control', 'telemetry']) {
      const want = new Set([...(clusters.includes(c) ? ['Connect'] : []), ...(u.writes.some((t) => clusterOf(t) === c) ? ['WriteDataIdempotently'] : [])]);
      for (const a of want) if (!granted.has(`${c} cluster  ${a}`)) problems.push(`${name} ${c}: kafka-cluster:${a}가 클러스터 자원에 없다`);
      for (const a of ['Connect', 'WriteDataIdempotently', 'DescribeCluster']) if (!want.has(a) && granted.has(`${c} cluster  ${a}`)) problems.push(`${name} ${c}: 쓰지 않는 권한 kafka-cluster:${a}`);
    }
    const need = (topic, action) => {
      if (!granted.has(`${clusterOf(topic)} topic ${topic} ${action}`)) problems.push(`${name} ${topic}: kafka-cluster:${action}가 토픽 자원에 없다`);
    };
    for (const t of u.reads) for (const a of ['DescribeTopic', 'ReadData']) need(t, a);
    for (const t of u.writes) for (const a of ['DescribeTopic', 'WriteData']) need(t, a);
    for (const g of u.groups) for (const a of ['DescribeGroup', 'AlterGroup']) if (![...granted].some((x) => x.endsWith(` group ${g} ${a}`))) problems.push(`${name} ${g}: kafka-cluster:${a}가 그룹 자원에 없다`);
    for (const x of granted) {
      const [c, type, resource, action] = x.split(' ');
      if (action === 'WriteData' && !u.writes.includes(resource) && !(`${name} 쓰기 ${resource}` in KNOWN_UNUSED)) problems.push(`${name} ${c}: 쓰지 않는 권한 kafka-cluster:WriteData ${resource}`);
      if (type === 'group' && !u.reads.some((t) => clusterOf(t) === c)) problems.push(`${name} ${c}: 읽지 않는 클러스터의 그룹 ${resource}`);
    }
  }
  return uniq(problems);
}

const STACKS = 'infra/stacks';
const tfFiles = (root) => {
  const out = {};
  for (const f of readdirSync(join(root, STACKS), { recursive: true, encoding: 'utf8' })) if (f.endsWith('.tf') && !f.includes('.terraform')) out[`${STACKS}/${f.replaceAll('\\', '/')}`] = readFileSync(join(root, STACKS, f), 'utf8');
  return out;
};

/**
 * 정책에 적히는 클러스터 이름과 스택이 만드는 이름이 어긋나지 않게 한 곳(local.msk_cluster_names)에서만 오게 한다.
 * MSK 클러스터를 만드는 스택마다 보고, msk-iam 모듈을 부르면 같은 값을 넘기는지 본다.
 */
export function clusterNameProblems(files = tfFiles(ROOT)) {
  const problems = [];
  const byStack = new Map();
  for (const [f, text] of Object.entries(files)) byStack.set(dirname(f), [...(byStack.get(dirname(f)) ?? []), [f, text]]);
  for (const [stack, list] of byStack) {
    const all = list.map(([, t]) => t).join('\n');
    const clusters = [...all.matchAll(/resource "aws_msk_cluster" "(\w+)" \{[\s\S]*?\n\}/g)];
    for (const c of clusters) if (!/\n\s*cluster_name\s*=\s*local\.msk_cluster_names\["[\w-]+"\]/.test(c[0])) problems.push(`${stack}: 클러스터 ${c[1]}의 이름이 local.msk_cluster_names에서 오지 않는다`);
    if (clusters.length > 0) {
      const names = /msk_cluster_names = \{([\s\S]*?)\n\s*\}/.exec(all)?.[1] ?? '';
      for (const n of ['trade-control', 'telemetry']) {
        if (!new RegExp(`^\\s*${n}\\s*=`, 'm').test(names)) problems.push(`${stack}: msk_cluster_names에 ${n}이 없다`);
        else if (!clusters.some((c) => c[0].includes(`local.msk_cluster_names["${n}"]`))) problems.push(`${stack}: ${n} 이름을 쓰는 클러스터가 없다`);
      }
    }
    for (const [f, text] of list) {
      for (const m of text.matchAll(/module "[\w-]+" \{[\s\S]*?\n\}/g)) {
        if (/source\s*=\s*"[^"]*modules\/msk-iam"/.test(m[0]) && !/cluster_names\s*=\s*local\.msk_cluster_names\b/.test(m[0])) problems.push(`${f}: msk-iam 모듈이 local.msk_cluster_names를 받지 않는다`);
      }
    }
  }
  return problems;
}

/** 방송형 소비 그룹 `<서비스>-<pod>.<제어 토픽>` */
const POD_GROUP = /^([a-z][a-z-]*[a-z])-<pod>\.(control\.(?:settings|sessions-terminated))$/;

const HEAD = '생성 파일이다. 손으로 고치지 않는다(원천 deploy/data/peaket-data.yaml mskIam, node tools/ci/kafka-acl.mjs --write)';
const snake = (name) => name.replaceAll('-', '_');

/** infra/modules/msk-iam의 세 파일. kept는 지금 계획에서 이어받는 칸(Pod Identity 동작·조사용 라벨 키)이다 */
export function renderInfra(workloads, kept) {
  const podActions = new Map((kept.workloads ?? []).map((w) => [w.name, w.podIdentityActions ?? []]));
  const short = (a) => a.replace('kafka-cluster:', '');
  const plan = {
    $comment: `PEAKET 워크로드별 MSK IAM 역할 계획(기능 F-09-4, HOT-440, docs/devops.md §9.4·D-T30). 토픽·소비자 그룹 권한은 MSK 전용 역할에만 두고, Pod Identity 역할에는 kafka-cluster 권한을 두지 않는다. 실제 역할 생성은 AWS 계정 뒤(미실행). ${HEAD}. podIdentityActions와 invRefKeys만 여기서 고친다.`,
    workloads: workloads.map((w) => {
      const clusters = {};
      for (const p of w.mskRole.permissions) {
        const own = p.resources.filter((r) => r.startsWith('cluster:')).map((r) => r.slice(8));
        const topics = p.resources.filter((r) => r.startsWith('topic:')).map((r) => r.slice(6));
        const groups = p.resources.filter((r) => r.startsWith('group:')).map((r) => r.slice(6));
        // 연결과 멱등 쓰기는 클러스터 자원에 준다(ACTION_RESOURCE). 멱등 쓰기는 그 클러스터의 토픽에 쓰는 문장에만 있다
        const has = (a) => p.actions.includes(`kafka-cluster:${a}`);
        for (const c of own) {
          const entry = ((clusters[c] ??= [])[0]?.cluster ? clusters[c] : (clusters[c].unshift({ cluster: c, actions: [] }), clusters[c]))[0];
          const wants = [...(has('Connect') ? ['Connect'] : []), ...(has('WriteDataIdempotently') && topics.some((t) => (own.length === 1 || clusterOf(t) === c) && w.writeTopics.includes(t)) ? ['WriteDataIdempotently'] : [])];
          entry.actions = uniq([...entry.actions, ...wants]);
        }
        const at = (t) => (own.length === 1 ? own[0] : clusterOf(t));
        for (const topic of topics) {
          const actions = ['DescribeTopic', ...(w.readTopics.includes(topic) ? ['ReadData'] : []), ...(w.writeTopics.includes(topic) ? ['WriteData'] : [])].filter((a) => p.actions.map(short).includes(a));
          (clusters[at(topic)] ??= []).push({ topic, actions });
        }
        // 그룹은 그 문장에서 토픽을 읽는 클러스터마다 적는다(두 클러스터를 읽는 작업자는 클러스터마다 같은 이름의 그룹을 쓴다)
        const readsAt = (c) => own.length === 1 || topics.some((t) => clusterOf(t) === c && w.readTopics.includes(t));
        for (const c of own.filter(readsAt)) for (const group of groups) (clusters[c] ??= []).push({ group, actions: ['DescribeGroup', 'AlterGroup'].filter((a) => p.actions.map(short).includes(a)) });
      }
      return {
        name: w.name,
        podIdentityRole: w.podIdentityRole.name,
        mskRole: w.mskRole.name,
        trust: { principal: `pod-identity:${w.podIdentityRole.name}`, actions: ['sts:AssumeRole'] },
        sessionName: `${w.name}-{env}`,
        podIdentityActions: podActions.get(w.name) ?? [],
        clusters,
      };
    }),
    ...(kept.invRefKeys ? { invRefKeys: kept.invRefKeys } : {}),
  };
  // 환경 이름은 모듈 변수가 채운다. 파드 이름은 뜰 때 정해지므로 그 자리만 별표다(ADR-0570). 제어 토픽 그룹 밖에서는 받지 않는다
  const named = (name) => {
    const filled = name.replaceAll('<env>', '${var.environment}').replace(POD_GROUP, '$1-*.$2');
    if (filled.includes('<pod>')) throw new Error(`파드 이름 자리는 제어 토픽 그룹에만 쓴다: ${name}`);
    return filled;
  };
  const arn = (type, cluster, name) => `"arn:aws:kafka:\${var.region}:\${var.account_id}:${type}/\${var.cluster_names["${cluster}"]}/*${name === undefined ? '' : `/${named(name)}`}"`;
  const statement = (actions, resources) => ['      {', '        Effect = "Allow"', `        Action = [${actions.map((a) => `"kafka-cluster:${a}"`).join(', ')}]`, '        Resource = [', ...resources.map((r) => `          ${r},`), '        ]', '      },'].join('\n');
  const main = [
    `# ${HEAD}.`,
    '# 연결(Connect)과 멱등 쓰기는 클러스터 자원에, 나머지는 토픽·그룹마다 하나씩 준다(AWS가 정한 동작별 자원). ARN의 별표는 클러스터의 고유 번호(만들 때 정해짐) 자리다.',
    'locals {',
    '  iam = jsondecode(file("${path.module}/iam-plan.json"))',
    '  # 환경 이름과 제어 토픽 그룹의 파드 이름(정책에서는 별표, ADR-0570)을 뺀 뒤에도 남은 자리 표시자',
    '  placeholders = distinct(regexall("<[a-z]+>", join(" ", flatten([for w in local.iam.workloads : [for entries in values(w.clusters) : [for e in entries : replace(replace(try(e.group, e.topic, ""), "<env>", var.environment), "/-<pod>\\\\.control\\\\.(settings|sessions-terminated)$/", "")]]]))))',
    '}',
    '',
    '# 자리 표시자가 남은 권한은 어떤 그룹과도 맞지 않는다. 만들기 전에 계획에서 멈춘다.',
    'resource "terraform_data" "no_placeholders" {',
    '  lifecycle {',
    '    precondition {',
    '      condition     = length(local.placeholders) == 0',
    '      error_message = "소비자 그룹 이름에 자리 표시자가 남았다: ${join(", ", local.placeholders)} (docs/devops.md §9.4)"',
    '    }',
    '  }',
    '}',
    ...plan.workloads.flatMap((w) => {
      const s = snake(w.name);
      const statements = Object.entries(w.clusters).flatMap(([cluster, entries]) => {
        const byActions = new Map();
        for (const e of entries) {
          const k = e.actions.join();
          byActions.set(k, { actions: e.actions, resources: [...(byActions.get(k)?.resources ?? []), e.cluster ? arn('cluster', cluster) : e.topic ? arn('topic', cluster, e.topic) : arn('group', cluster, e.group)] });
        }
        return [...byActions.values()].map((x) => statement(x.actions, x.resources));
      });
      const role = (kind, name, principal, action) => ['', `resource "aws_iam_role" "${s}_${kind}" {`, `  name = "${name}"`, '  assume_role_policy = jsonencode({', '    Version = "2012-10-17"', '    Statement = [{', '      Effect    = "Allow"', `      Principal = ${principal}`, `      Action    = ${action}`, '    }]', '  })', '}'];
      return [
        ...role('pod_identity', w.podIdentityRole, '{ Service = "pods.eks.amazonaws.com" }', '["sts:AssumeRole", "sts:TagSession"]'),
        ...role('msk', w.mskRole, `{ AWS = "arn:aws:iam::\${var.account_id}:role/${w.podIdentityRole}" }`, '"sts:AssumeRole"'),
        '',
        `resource "aws_iam_policy" "${s}_msk" {`,
        `  name = "${w.mskRole}-policy"`,
        '  policy = jsonencode({',
        '    Version = "2012-10-17"',
        '    Statement = [',
        ...statements,
        '    ]',
        '  })',
        '}',
        '',
        `resource "aws_iam_role_policy_attachment" "${s}_msk" {`,
        `  role       = aws_iam_role.${s}_msk.name`,
        `  policy_arn = aws_iam_policy.${s}_msk.arn`,
        '}',
      ];
    }),
    '',
  ].join('\n');
  const width = Math.max(...plan.workloads.map((w) => w.name.length));
  const map = (kind) => plan.workloads.map((w) => `    ${w.name.padEnd(width)} = aws_iam_role.${snake(w.name)}_${kind}.arn`);
  const outputs = [
    `# ${HEAD}.`,
    'output "pod_identity_role_arns" {',
    '  description = "워크로드 → Pod Identity 역할 ARN. EKS Pod Identity 연결은 스택(F-09-1)이 만든다."',
    '  value = {',
    ...map('pod_identity'),
    '  }',
    '}',
    '',
    'output "msk_role_arns" {',
    '  description = "워크로드 → MSK 전용 역할 ARN. 앱은 이 역할만 맡고 고정 세션 이름을 쓴다(D-T30 ②)."',
    '  value = {',
    ...map('msk'),
    '  }',
    '}',
    '',
    'output "msk_session_names" {',
    '  description = "워크로드 → 고정 세션 이름. `<워크로드>-<환경>` 꼴이며 앱 환경 값이 같은 값을 쓴다."',
    '  value       = { for workload in jsondecode(file("${path.module}/iam-plan.json")).workloads : workload.name => replace(workload.sessionName, "{env}", var.environment) }',
    '}',
    '',
  ].join('\n');
  return { 'iam-plan.json': `${JSON.stringify(plan, null, 2)}\n`, 'main.tf': main, 'outputs.tf': outputs };
}

export const infraFiles = (root = ROOT) => renderInfra(loadWorkloads(root), JSON.parse(readFileSync(join(root, MODULE, 'iam-plan.json'), 'utf8')));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { usage, problems, backfillGroups } = kafkaUsage();
  if (process.argv.includes('--usage')) {
    for (const [name, u] of [...usage].sort()) console.log(`${name}\n  읽기 ${u.reads.join(', ') || '없음'}\n  쓰기 ${u.writes.join(', ') || '없음'}\n  그룹 ${u.groups.join(', ') || '없음'}`);
    console.log(`다시 채우기 때만 쓰는 그룹: ${backfillGroups.join(', ') || '없음'}`);
  }
  if (process.argv.includes('--write')) for (const [name, text] of Object.entries(infraFiles())) writeFileSync(join(ROOT, MODULE, name), text);
  const { missing, unused } = compareAcl(usage, loadWorkloads());
  const surprise = unused.filter((u) => !(u in KNOWN_UNUSED));
  const stale = Object.keys(KNOWN_UNUSED).filter((u) => !unused.includes(u));
  const drift = Object.entries(infraFiles()).filter(([name, text]) => readFileSync(join(ROOT, MODULE, name), 'utf8').replaceAll('\r\n', '\n') !== text).map(([name]) => `${MODULE}/${name}`);
  const lines = [
    ...unlistedServices().map((s) => `Kafka를 쓰는데 목록에 없는 서비스: ${s}`),
    ...problems,
    ...clusterProblems(),
    ...policyProblems(readFileSync(join(ROOT, MODULE, 'main.tf'), 'utf8').replaceAll('\r\n', '\n'), usage),
    ...clusterNameProblems(),
    ...missing.map((m) => `권한 없음: ${m}`),
    ...surprise.map((m) => `쓰지 않는 권한: ${m}`),
    ...stale.map((m) => `KNOWN_UNUSED가 낡았다: ${m}`),
    ...drift.map((m) => `원천과 다르다(--write): ${m}`),
  ];
  for (const l of lines) console.error(l);
  console.log(lines.length === 0 ? 'kafka-acl: 코드와 권한 선언이 같다' : `kafka-acl: ${lines.length}건이 어긋난다`);
  process.exit(lines.length === 0 ? 0 : 1);
}
