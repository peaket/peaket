// Game Day 훈련의 실제 무대 부품: kind 클러스터 하나에만 닿는 kubectl·노드 명령, 장애 주입기, 되돌리기, 표본 수집.
//
// 정본: docs/verification.md §5.2. 계획: docs/review/plans/GAMEDAY-prep-2026-12-24.md.
//
// 대상 확인(guard)
// - 정해 둔 두 클러스터 이름만 받는다. 접속 설정의 클러스터·주소와 실행 중인 kind 노드의 꼬리표·포트가 모두 같은 하나를 가리켜야 한다.
// - 확인을 통과하기 전에는 다른 명령을 보내지 않고, 네임스페이스는 무대마다 정해 둔 것만 받는다.
// 주입기(FAULTS)
// - inject는 바꾸기 전에 되돌리는 법을 일지에 적는다. prove는 명령의 성공이 아니라 걸린 결과를 읽는다.
import { execFile } from 'node:child_process';
import { freemem } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { nodeProcessTools } from './fault-injector.mjs';
import { notificationsOf } from './gameday-alerting.mjs';
import { cpuUtilBetween, parseProcStat } from './host-metrics.mjs';

const GiB = 1024 ** 3;
const NAME = /^[a-z0-9]([a-z0-9.-]{0,61}[a-z0-9])?$/;
const DB_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const FILL_PREFIX = 'gameday:fill:';
const LOCK_APP = 'peaket-gameday-lock';
const REPLICA = 'gd-valkey-replica';
const PROM = '/api/v1/namespaces/observability/services/prometheus:9090/proxy/api/v1';

/** 훈련을 돌려도 되는 무대. 여기에 없는 클러스터·네임스페이스는 건드리지 못한다 */
export const STAGES = Object.freeze({
  v1: Object.freeze({
    cluster: 'peaket',
    namespaces: Object.freeze(['v1', 'kafka', 'observability']),
    postgres: Object.freeze({ ns: 'v1', name: 'postgres' }),
    databases: Object.freeze({ purchase: 'v1_purchase', payment: 'v1_payment' }),
  }),
  demo: Object.freeze({
    cluster: 'lane4-demo',
    namespaces: Object.freeze(['queue', 'purchase', 'core', 'kafka', 'observability', 'envoy-gateway-system']),
    postgres: Object.freeze({ ns: 'purchase', name: 'demo-postgres' }),
    databases: Object.freeze({ purchase: 'peaket_demo_purchase', payment: 'peaket_demo_payment' }),
  }),
});

/** 경보를 부르는 이름. 여정마다 규칙이 따로인 번 레이트 경보는 '이름:여정'으로도 부른다 */
const alertIds = (alertname, journey) => (journey ? [alertname, `${alertname}:${journey}`] : [alertname]);

const run = (cmd, args, o = {}) =>
  new Promise((resolve, reject) => {
    const { input, ...rest } = o;
    const child = execFile(cmd, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 28, windowsHide: true, env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...rest }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${basename(cmd)} ${args.slice(0, 6).join(' ')}: ${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve(stdout);
    });
    child.stdin?.end(input ?? '');
  });

/**
 * 무대 하나의 부품을 만든다.
 * @param {{ stage: 'v1'|'demo', kubectlPath: string, kubeconfig: string, lockTag: string, lockRoot?: string, exec?: typeof run, now?: () => number, sleep?: (ms: number) => Promise<void>, freeMemory?: () => number }} o
 */
export function createKube(o) {
  const stage = STAGES[o.stage];
  if (!stage) throw new Error(`모르는 무대: ${o.stage}`);
  const exec = o.exec ?? run;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const freeMemory = o.freeMemory ?? freemem;
  const lockRoot = o.lockRoot ?? 'D:/ticketpass-locks';
  const node = `${stage.cluster}-control-plane`;
  let verified = false;

  const rawKubectl = (args, opt) => exec(o.kubectlPath, ['--kubeconfig', o.kubeconfig, ...args], opt);
  const rawDocker = (args, opt) => exec('docker', args, opt);
  const needGuard = () => { if (!verified) throw new Error('대상 클러스터를 확인하기 전에는 명령을 보내지 않는다'); };
  /** 네임스페이스가 정해진 kubectl. 무대 밖 네임스페이스와 전체 네임스페이스 명령은 없다 */
  const kc = (ns, args, opt) => {
    needGuard();
    if (!stage.namespaces.includes(ns)) throw new Error(`이 무대의 네임스페이스가 아니다: ${ns}`);
    return rawKubectl(['-n', ns, ...args], opt);
  };
  const onNode = (args, opt) => {
    needGuard();
    return rawDocker(['exec', node, ...args], opt);
  };
  const raw = (path) => { needGuard(); return rawKubectl(['get', '--raw', path]); };
  const processes = nodeProcessTools(onNode);

  const name = (n) => { if (!NAME.test(n)) throw new Error(`이름이 틀렸다: ${n}`); return n; };
  const deployment = async (ns, n) => JSON.parse(await kc(ns, ['get', 'deploy', name(n), '-o', 'json']));
  const selectorOf = (d) => Object.entries(d.spec.selector.matchLabels).map(([k, v]) => `${k}=${v}`).join(',');
  const pods = async (ns, selector) => {
    const items = JSON.parse(await kc(ns, ['get', 'pods', ...(selector ? ['-l', selector] : []), '-o', 'json'])).items ?? [];
    return items
      .filter((p) => !['Succeeded', 'Failed'].includes(p.status?.phase))
      .map((p) => ({
        name: p.metadata.name,
        uid: p.metadata.uid,
        ip: p.status?.podIP ?? null,
        deleting: Boolean(p.metadata.deletionTimestamp),
        annotations: p.metadata.annotations ?? {},
        labels: p.metadata.labels ?? {},
        ready: (p.status?.conditions ?? []).some((c) => c.type === 'Ready' && c.status === 'True'),
        restarts: (p.status?.containerStatuses ?? []).reduce((n, c) => n + (c.restartCount ?? 0), 0),
        containers: Object.fromEntries((p.status?.containerStatuses ?? []).map((c) => [c.name, String(c.containerID ?? '').replace(/^[a-z0-9-]+:\/\//, '')])),
        spec: p.spec,
      }));
  };
  const podsOf = async (ns, deploy) => pods(ns, selectorOf(await deployment(ns, deploy)));
  const livePod = async (ns, deploy) => {
    const p = (await podsOf(ns, deploy)).find((x) => x.ready && !x.deleting);
    if (!p) throw new Error(`${ns}/${deploy}에 준비된 파드가 없다`);
    return p;
  };
  const scale = (ns, n, replicas) => kc(ns, ['scale', `deploy/${name(n)}`, `--replicas=${replicas}`]);
  const redis = async (ns, deploy, args) => (await kc(ns, ['exec', (await livePod(ns, deploy)).name, '--', 'valkey-cli', ...args])).trim();
  const infoValue = async (ns, deploy, section, key) => {
    const text = await redis(ns, deploy, ['INFO', section]);
    return text.split(/\r?\n/).find((l) => l.startsWith(`${key}:`))?.slice(key.length + 1).trim() ?? null;
  };
  const sql = async (db, text) => {
    if (!DB_NAME.test(db)) throw new Error(`DB 이름이 틀렸다: ${db}`);
    const { ns, name: pg } = stage.postgres;
    return (await kc(ns, ['exec', `deploy/${pg}`, '--', 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qtAX', '-c', text])).trim();
  };
  const until = async (what, seconds, probe) => {
    const end = now() + seconds * 1000;
    for (;;) {
      if (await probe()) return;
      if (now() >= end) throw new Error(`${what}: ${seconds}초 안에 되지 않았다`);
      await sleep(500);
    }
  };
  const query = async (expr) => {
    const r = JSON.parse(await raw(`${PROM}/query?query=${encodeURIComponent(expr)}`));
    if (r.status !== 'success') throw new Error('Prometheus 조회 실패');
    return r.data.result;
  };
  /** 값이 하나뿐인 쿼리. 결과가 없으면 null이다(0이 아니다) */
  const scalar = async (expr) => {
    const v = Number((await query(expr))[0]?.value?.[1] ?? NaN);
    return Number.isFinite(v) ? v : null;
  };

  /** 대상 확인. 하나라도 어긋나면 던지고, 그 뒤 명령을 막는다 */
  async function guard() {
    verified = false;
    const wrong = (why) => { throw new Error(`대상 확인 실패: ${why}`); };
    if (basename(o.kubeconfig) !== `kubeconfig-${stage.cluster}`) wrong(`접속 설정 파일 이름이 kubeconfig-${stage.cluster}가 아니다`);
    const cfg = JSON.parse(await rawKubectl(['config', 'view', '--minify', '-o', 'json']));
    if (cfg['current-context'] !== `kind-${stage.cluster}`) wrong(`접속 설정이 kind-${stage.cluster}가 아니다(${cfg['current-context']})`);
    const server = new URL(cfg.clusters?.[0]?.cluster?.server ?? 'http://invalid');
    if (server.hostname !== '127.0.0.1') wrong(`API 서버가 이 PC가 아니다(${server.hostname})`);
    const info = JSON.parse(await rawDocker(['inspect', node]))[0];
    if (info?.State?.Running !== true) wrong(`${node}가 켜져 있지 않다`);
    if (info.Config?.Labels?.['io.x-k8s.kind.cluster'] !== stage.cluster) wrong(`${node}의 kind 꼬리표가 다르다`);
    const ports = (info.NetworkSettings?.Ports?.['6443/tcp'] ?? []).map((p) => p.HostPort);
    if (!ports.includes(server.port)) wrong('접속 설정의 포트가 그 노드의 포트가 아니다');
    const nodes = JSON.parse(await rawKubectl(['get', 'nodes', '-o', 'json'])).items.map((n) => n.metadata.name);
    if (nodes.length !== 1 || nodes[0] !== node) wrong(`노드가 ${node} 하나가 아니다(${nodes.join(', ')})`);
    verified = true;
  }

  /** 이 갈래가 Docker 잠금을 쥐고 있는가 */
  const holdsLock = () => ['docker', 'docker-2'].some((slot) => {
    const f = join(lockRoot, slot, 'owner.txt');
    return existsSync(f) && readFileSync(f, 'utf8').split(/\r?\n/)[0].trim() === o.lockTag;
  });

  const REQUIREMENTS = {
    /** 고른 파드가 n개 이상 준비돼 있어야 한다 */
    async pods(r) {
      const n = (await pods(r.ns, r.selector)).filter((p) => p.ready && !p.deleting).length;
      return n >= r.min ? null : `${r.what} ${n}개(필요 ${r.min}개)`;
    },
    /** 멈춰 있는 동안 생존 검사가 파드를 다시 띄우지 않을 여유 */
    async livenessRoom(r) {
      for (const p of await pods(r.ns, r.selector)) {
        const probe = p.spec.containers.find((c) => c.name === r.container)?.livenessProbe;
        const room = probe ? (probe.failureThreshold ?? 3) * (probe.periodSeconds ?? 10) : Infinity;
        if (room <= r.seconds + 30) return `${p.name}의 생존 검사 여유가 ${room}초라 ${r.seconds}초 정지 도중 다시 뜬다`;
      }
      return null;
    },
    /** valkey-cli로 바로 다루려면 TLS를 끈 무대여야 한다 */
    async plainRedis(r) {
      const d = await deployment(r.ns, r.name);
      return JSON.stringify(d.spec.template.spec.containers[0].args ?? []).includes('--tls-port') ? `${r.name}가 TLS로 떠 있다. 무대를 --redis-tls off로 올린다` : null;
    },
  };

  /** 돌리기 전에 갖춰야 할 것 가운데 빠진 것 */
  async function preflight(spec, limits) {
    const missing = [];
    const attempt = async (what, f) => {
      try {
        const why = await f();
        if (why) missing.push(why);
      } catch (e) {
        missing.push(`${what}: ${e.message}`);
      }
    };
    if (!holdsLock()) missing.push(`Docker 잠금을 ${o.lockTag} 이름으로 쥐고 있지 않다`);
    const free = freeMemory() / GiB;
    if (free < limits.minFreeMemoryGb) missing.push(`여유 메모리가 ${free.toFixed(1)}GB다(최소 ${limits.minFreeMemoryGb}GB)`);
    for (const w of spec.watch) {
      await attempt(`${w.ns}/${w.name}`, async () => {
        const d = await deployment(w.ns, w.name);
        return d.spec.replicas > 0 && d.status?.readyReplicas === d.spec.replicas ? null : `${w.ns}/${w.name}가 모두 준비돼 있지 않다(${d.status?.readyReplicas ?? 0}/${d.spec.replicas})`;
      });
    }
    for (const r of spec.requires ?? []) await attempt(r.what ?? r.kind, () => REQUIREMENTS[r.kind](r));
    await attempt('Prometheus', async () => ((await scalar('vector(1)')) === 1 ? null : 'Prometheus가 답하지 않는다'));
    return missing;
  }

  let cpuBefore = null;
  async function hostCpuPct() {
    const cur = parseProcStat(await onNode(['cat', '/proc/stat']));
    const pct = cpuBefore ? cpuUtilBetween(cpuBefore, cur) : null;
    cpuBefore = cur;
    return pct === null ? null : Math.round(pct * 10) / 10;
  }

  /** 파드의 관리 포트에서 바로 읽은 지표 하나의 최댓값(Prometheus가 멈춘 훈련이 쓴다) */
  async function directMetric({ ns, deploy, metric }) {
    const values = [];
    for (const p of await podsOf(ns, deploy)) {
      if (!p.ready) continue;
      const port = p.annotations['prometheus.io/port'];
      const text = await raw(`/api/v1/namespaces/${ns}/pods/${p.name}:${port}/proxy/metrics`);
      for (const line of text.split('\n')) {
        if (line.startsWith(`${metric}{`) || line.startsWith(`${metric} `)) values.push(Number(line.slice(line.lastIndexOf(' ') + 1)));
      }
    }
    const good = values.filter(Number.isFinite);
    return good.length ? Math.max(...good) : null;
  }

  /** 표본 하나. 읽지 못한 칸은 비운다(0으로 채우지 않는다) */
  async function sample(spec) {
    const settle = async (p) => { try { return await p; } catch { return null; } };
    const workloads = {};
    const metrics = {};
    await Promise.all([
      ...spec.watch.map(async (w) => {
        const list = await settle(podsOf(w.ns, w.name));
        workloads[w.name] = list && { ready: list.filter((p) => p.ready && !p.deleting).length, restarts: list.reduce((n, p) => n + p.restarts, 0) };
      }),
      ...Object.entries(spec.metrics ?? {}).map(async ([k, q]) => { metrics[k] = await settle(typeof q === 'string' ? scalar(q) : q.sql ? sql(stage.databases[q.db], q.sql).then(Number) : directMetric(q)); }),
    ]);
    const firing = await settle(query('ALERTS{alertstate="firing"}'));
    return { workloads, metrics, alerts: firing && [...new Set(firing.flatMap((r) => alertIds(r.metric.alertname, r.metric.journey)))], hostCpuPct: await settle(hostCpuPct()) };
  }

  /** 실려 있는 경보 규칙 이름. 읽지 못하면 null */
  async function rules() {
    try {
      const r = JSON.parse(await raw(`${PROM}/rules?type=alert`));
      return r.data.groups.flatMap((g) => g.rules.flatMap((x) => alertIds(x.name, x.labels?.journey)));
    } catch {
      return null;
    }
  }

  /** 사람에게 간 알림(Alertmanager가 보낸 것). 경보 길을 세우지 않았으면 null */
  async function notifications() {
    try {
      return notificationsOf(JSON.parse(await raw('/api/v1/namespaces/observability/services/gd-alert-log:8080/proxy/log')));
    } catch {
      return null;
    }
  }

  /** 비상 런북으로 명령 하나를 만들고 두 사람이 서명해 보낸다(제품의 peaket-runbook 코드). 받는 쪽 답을 돌려준다 */
  async function runbook(ns, preset, eventId) {
    const holder = await leaseHolder(ns, 'admission-ctrl');
    const leader = (await podsOf(ns, 'admission-ctrl')).find((p) => p.name === holder);
    if (!leader?.ip) throw new Error('입장 제어 리더 파드를 찾지 못했다');
    const pod = await livePod(ns, 'gd-runbook');
    const out = await kc(ns, ['exec', pod.name, '--', 'node', '/scripts/runbook.mjs', preset, eventId, `${leader.ip}:50061`]);
    const line = out.split('\n').find((l) => l.startsWith('@@RESULT '));
    if (!line) throw new Error(`런북이 결과를 내지 않았다: ${out.slice(-200)}`);
    return JSON.parse(line.slice('@@RESULT '.length));
  }

  const simFault = (code) => `
const auth = 'Basic ' + Buffer.from(process.env.PG_SIMULATOR_SECRET_KEY + ':').toString('base64');
const r = await fetch('http://127.0.0.1:' + (process.env.PG_SIMULATOR_PORT ?? 8790) + '/sim/faults', ${code});
if (!r.ok) throw new Error('HTTP ' + r.status);`;
  const inSimulator = async (ns, code) => kc(ns, ['exec', (await livePod(ns, 'pg-simulator')).name, '--', 'node', '--input-type=module', '-e', simFault(code)]);
  const usedCpu = async (f) => Number(await infoValue(f.ns, f.name, 'cpu', 'used_cpu_user')) + Number(await infoValue(f.ns, f.name, 'cpu', 'used_cpu_sys'));
  const leaseHolder = async (ns, lease) => (await kc(ns, ['get', 'lease', name(lease), '-o', 'jsonpath={.spec.holderIdentity}'])).trim();
  const serviceSelector = async (ns, svc) => JSON.parse(await kc(ns, ['get', 'svc', name(svc), '-o', 'json'])).spec.selector;
  /** 선택자를 통째로 바꾼다(merge patch는 옛 칸을 남기므로 json patch를 쓴다) */
  const setSelector = (ns, svc, selector) => kc(ns, ['patch', 'svc', name(svc), '--type=json', '-p', JSON.stringify([{ op: 'replace', path: '/spec/selector', value: selector }])]);
  const replicaInSync = async (ns, deploy) => (await infoValue(ns, deploy, 'replication', 'master_link_status')) === 'up' && (await infoValue(ns, deploy, 'replication', 'master_sync_in_progress')) === '0';

  /** 장애 종류마다 거는 법(inject)과 걸렸음을 읽는 법(prove) */
  const FAULTS = {
    'scale-zero': {
      async inject(f, journal) {
        for (const t of f.targets) {
          const replicas = (await deployment(t.ns, t.name)).spec.replicas;
          if (!(replicas > 0)) throw new Error(`${t.name}가 이미 0개다`);
          journal({ op: 'scale', ns: t.ns, name: t.name, replicas });
          await scale(t.ns, t.name, 0);
          for (const p of await podsOf(t.ns, t.name)) await kc(t.ns, ['delete', 'pod', p.name, '--grace-period=0', '--force', '--ignore-not-found']);
        }
      },
      async prove(f) {
        const left = [];
        for (const t of f.targets) left.push(...(await podsOf(t.ns, t.name)).map((p) => p.name));
        return { ok: left.length === 0, evidence: left.length ? `남은 파드 ${left.join(', ')}` : `${f.targets.map((t) => t.name).join('·')}의 파드가 0개다` };
      },
    },
    'process-stop': {
      async inject(f, journal) {
        const all = (await pods(f.ns, f.selector)).filter((p) => p.ready);
        const chosen = f.only ? all.slice(0, f.only) : all;
        if (!chosen.length) throw new Error('멈출 파드가 없다');
        if (f.kafka) {
          // Strimzi 운영자는 답하지 않는 브로커를 다시 띄운다. 임시 저장소라 그러면 토픽이 사라지므로 먼저 멈추게 한다
          journal({ op: 'kafka-unpause', ns: f.ns, name: f.kafka });
          await kc(f.ns, ['annotate', 'kafka', name(f.kafka), 'strimzi.io/pause-reconciliation=true', '--overwrite']);
          await until('Kafka 운영자 멈춤', 180, async () => JSON.parse(await kc(f.ns, ['get', 'kafka', f.kafka, '-o', 'json'])).status?.conditions?.some((c) => c.type === 'ReconciliationPaused' && c.status === 'True'));
        }
        const handle = [];
        for (const p of chosen) {
          const containerId = p.containers[f.container];
          const pid = await processes.pidOf(containerId);
          const pids = pid ? await processes.pidsOf(pid) : [];
          if (!pids.length) throw new Error(`${p.name}의 프로세스를 찾지 못했다`);
          journal({ op: 'resume', containerId });
          await processes.signal(pids, 'STOP');
          handle.push({ pod: p.name, uid: p.uid, restarts: p.restarts, pids });
        }
        return handle;
      },
      async prove(f, handle) {
        const cur = await pods(f.ns, f.selector);
        for (const h of handle) {
          const p = cur.find((x) => x.uid === h.uid);
          if (!p || p.restarts !== h.restarts) return { ok: false, evidence: `${h.pod}가 도중에 다시 떴다` };
          const states = await processes.states(h.pids);
          if (!states.length || states.some((s) => s !== 'T')) return { ok: false, evidence: `${h.pod}의 프로세스 상태 ${states.join('')}` };
        }
        return { ok: true, evidence: `${handle.map((h) => h.pod).join('·')}의 프로세스가 모두 멈춤(T) 상태다` };
      },
    },
    'leader-kill': {
      async inject(f) {
        const pod = await leaseHolder(f.ns, f.lease);
        const p = (await podsOf(f.ns, f.name)).find((x) => x.name === pod);
        if (!p) throw new Error(`Lease 보유자 ${pod}가 ${f.name}의 파드가 아니다`);
        const pid = await processes.pidOf(p.containers.app);
        if (!/^[1-9]\d*$/.test(pid)) throw new Error('리더의 프로세스를 찾지 못했다');
        await onNode(['sh', '-c', 'kill -s KILL "$1"', 'sh', pid]);
        return { pod, uid: p.uid, restarts: p.restarts };
      },
      async prove(f, h) {
        const p = (await podsOf(f.ns, f.name)).find((x) => x.uid === h.uid);
        const died = !p || p.restarts > h.restarts;
        return { ok: died, evidence: died ? `리더 ${h.pod}의 컨테이너가 죽었다` : `리더 ${h.pod}가 아직 살아 있다` };
      },
    },
    'pod-half-kill': {
      async inject(f) {
        const all = (await pods(f.ns, f.selector)).filter((p) => p.ready);
        if (all.length < 2) throw new Error('절반을 지우려면 파드가 둘 이상 있어야 한다');
        const victims = all.slice(0, Math.floor(all.length / 2));
        await kc(f.ns, ['delete', 'pod', ...victims.map((p) => p.name), '--grace-period=0', '--force']);
        return victims.map((p) => p.uid);
      },
      async prove(f, uids) {
        const left = (await pods(f.ns, f.selector)).filter((p) => uids.includes(p.uid));
        return { ok: left.length === 0, evidence: left.length ? '지운 파드가 남아 있다' : `파드 ${uids.length}개가 없어졌다` };
      },
    },
    'sim-delay': {
      async inject(f, journal) {
        journal({ op: 'sim-clear', ns: f.ns });
        await inSimulator(f.ns, `{ method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify({ op: 'confirm', kind: 'delay', ms: ${Number(f.ms)} }) }`);
      },
      /** 시뮬레이터가 받은 설정이 아니라, 부르는 쪽(payment-svc)이 잰 승인 시간이 길어졌는지 본다 */
      async prove(f) {
        const p99 = await scalar(f.proof);
        return { ok: p99 !== null && p99 * 1000 >= f.ms * 0.8, evidence: `부르는 쪽이 잰 승인 시간 ${p99 === null ? '읽지 못함' : `${p99.toFixed(2)}초`}(건 지연 ${f.ms / 1000}초)` };
      },
    },
    'db-refuse': {
      async inject(f, journal) {
        const db = stage.databases[f.db];
        journal({ op: 'db-allow', db });
        await sql('postgres', `alter database ${db} with allow_connections false`);
        await sql('postgres', `select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = '${db}'`);
      },
      async prove(f) {
        const db = stage.databases[f.db];
        const [allowed, connections] = (await sql('postgres', `select datallowconn, (select count(*) from pg_stat_activity where datname = d.datname) from pg_database d where datname = '${db}'`)).split('|');
        return { ok: allowed === 'f' && connections === '0', evidence: `${db}: 새 연결 ${allowed === 'f' ? '막힘' : '열림'}, 남은 연결 ${connections}개` };
      },
    },
    'db-lock': {
      async inject(f, journal) {
        const db = stage.databases[f.db];
        journal({ op: 'db-unlock' });
        const { ns, name: pg } = stage.postgres;
        const text = `begin; lock table ${f.table} in share row exclusive mode; select pg_sleep(${Number(f.seconds)}); rollback;`;
        await kc(ns, ['exec', `deploy/${pg}`, '--', 'sh', '-c', 'PGAPPNAME="$1" nohup psql -U postgres -d "$2" -c "$3" >/dev/null 2>&1 &', 'sh', LOCK_APP, db, text]);
      },
      async prove(f) {
        const n = await sql(stage.databases[f.db], `select count(*) from pg_locks l join pg_stat_activity a using (pid) where a.application_name = '${LOCK_APP}' and l.granted and l.relation = '${f.table}'::regclass and l.mode = 'ShareRowExclusiveLock'`);
        return { ok: n === '1', evidence: `${f.table} 잠금을 쥔 세션 ${n}개` };
      },
    },
    'redis-cpu': {
      async inject(f, journal) {
        journal({ op: 'kill-benchmark', ns: f.ns, name: f.name });
        const p = await livePod(f.ns, f.name);
        await kc(f.ns, ['exec', p.name, '--', 'sh', '-c', 'nohup valkey-benchmark -t get -c 50 -P 32 -n 1000000 -l -q >/dev/null 2>&1 &']);
      },
      async prove(f) {
        const [a, t] = [await usedCpu(f), now()];
        await sleep(3_000);
        const pct = Math.round(((await usedCpu(f)) - a) / ((now() - t) / 1000) * 100);
        return { ok: pct > f.percent, evidence: `${f.name}가 CPU 한 개의 ${pct}%를 쓴다(기준 ${f.percent}% 초과)` };
      },
    },
    'redis-fill': {
      async inject(f, journal) {
        const before = await redis(f.ns, f.name, ['CONFIG', 'GET', 'maxmemory']);
        const original = before.split(/\r?\n/)[1];
        if (!/^\d+$/.test(original ?? '')) throw new Error('maxmemory를 읽지 못했다');
        const used = Number(await infoValue(f.ns, f.name, 'memory', 'used_memory'));
        const max = f.maxMi * 1024 * 1024;
        // 10만 바이트 값 하나가 할당기에서 실제로 차지하는 크기(112KiB, valkey 8.1에서 봄)로 나눈다
        const count = Math.ceil((max * 0.92 - used) / 114_688);
        if (!(count > 0)) throw new Error(`이미 ${used}바이트를 쓰고 있어 ${f.maxMi}Mi 상한으로 채울 자리가 없다`);
        journal({ op: 'redis-restore', ns: f.ns, name: f.name, maxmemory: original, keys: count });
        await redis(f.ns, f.name, ['CONFIG', 'SET', 'maxmemory', String(max)]);
        await redis(f.ns, f.name, ['EVAL', `for i=1,tonumber(ARGV[1]) do redis.call('SET', '${FILL_PREFIX}'..i, string.rep('x', 100000)) end return 1`, '0', String(count)]);
      },
      async prove(f) {
        const used = Number(await infoValue(f.ns, f.name, 'memory', 'used_memory'));
        const max = Number(await infoValue(f.ns, f.name, 'memory', 'maxmemory'));
        const policy = await infoValue(f.ns, f.name, 'memory', 'maxmemory_policy');
        const ratio = max > 0 ? used / max : 0;
        return { ok: ratio >= 0.9 && policy === 'noeviction', evidence: `메모리 ${(ratio * 100).toFixed(1)}%, 축출 정책 ${policy}` };
      },
    },
    'scrape-block': {
      async inject(f, journal) {
        const names = [];
        for (const p of await podsOf(f.ns, f.name)) {
          journal({ op: 'scrape-allow', ns: f.ns, pod: p.name });
          await kc(f.ns, ['annotate', 'pod', p.name, 'prometheus.io/scrape=false', '--overwrite']);
          names.push(p.name);
        }
        return names;
      },
      async prove(f, names) {
        const left = await query(`up{pod=~"${names.join('|')}"}`);
        return { ok: names.length > 0 && left.length === 0, evidence: left.length ? `아직 긁히는 파드 ${left.length}개` : `${f.name}의 긁기 대상이 0개다` };
      },
    },
    /** 잘못 낸 명령: 진행 중인 회차 하나의 입장을 멈춘다. 되돌리기는 같은 길로 재개 명령을 보낸다 */
    'runbook-command': {
      async inject(f, journal) {
        const eventId = (await query('admission_target'))[0]?.metric.event_id;
        if (!eventId) throw new Error('진행 중인 회차가 없다');
        journal({ op: 'runbook', ns: f.ns, preset: f.undo, eventId });
        return runbook(f.ns, f.preset, eventId);
      },
      async prove(f, r) {
        return { ok: r.exitCode === 0 && r.applied.length > 0, evidence: `${f.preset}: 끝 코드 ${r.exitCode}, 적용한 파드 ${r.applied.map((a) => a.podName).join(', ') || '없음'}` };
      },
    },
    /** 부하 도구가 --sdk-block-at으로 스스로 만드는 장애. 여기서는 홀드는 이어지고 결제 접수만 끊긴 것을 확인한다 */
    'sdk-block': {
      async inject() {},
      async prove(f) {
        const [holds, accepts] = [await scalar(f.holds), await scalar(f.accepts)];
        return { ok: holds > 0 && accepts === 0, evidence: `첫 홀드 ${holds?.toFixed(2) ?? '읽지 못함'}건/초, 결제 접수 ${accepts?.toFixed(2) ?? '읽지 못함'}건/초` };
      },
    },
    /** 관리형 장애 조치 대신: 복제본을 붙여 맞춘 뒤 주 노드를 강제로 끝내고, 복제본을 승격해 Service를 옮긴다 */
    'redis-failover': {
      async inject(f, journal) {
        const live = await deployment(f.ns, f.name);
        journal({ op: 'delete-deployment', ns: f.ns, name: REPLICA });
        const labels = { 'app.kubernetes.io/name': REPLICA, 'app.kubernetes.io/part-of': 'peaket-gameday' };
        const template = structuredClone(live.spec.template);
        template.metadata = { labels };
        const c = template.spec.containers[0];
        c.args = [...(c.args ?? []), '--replicaof', `${f.name}.${f.ns}.svc.cluster.local`, '6379'];
        await kc(f.ns, ['apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: REPLICA, namespace: f.ns, labels }, spec: { replicas: 1, selector: { matchLabels: labels }, template } }) });
        await until('복제본 맞추기', 60, async () => { try { return await replicaInSync(f.ns, REPLICA); } catch { return false; } });
        journal({ op: 'redis-failback', ns: f.ns, name: f.name, selector: await serviceSelector(f.ns, f.name), replicas: live.spec.replicas });
        const primary = await livePod(f.ns, f.name);
        await scale(f.ns, f.name, 0);
        await kc(f.ns, ['delete', 'pod', primary.name, '--grace-period=0', '--force', '--ignore-not-found']);
        await redis(f.ns, REPLICA, ['REPLICAOF', 'NO', 'ONE']);
        await setSelector(f.ns, f.name, labels);
      },
      async prove(f) {
        const left = await podsOf(f.ns, f.name);
        const role = await infoValue(f.ns, REPLICA, 'replication', 'role');
        const selector = await serviceSelector(f.ns, f.name);
        const ok = left.length === 0 && role === 'master' && selector['app.kubernetes.io/name'] === REPLICA;
        return { ok, evidence: `옛 주 노드 파드 ${left.length}개, 복제본 역할 ${role}, 주소가 가리키는 곳 ${selector['app.kubernetes.io/name']}` };
      },
    },
  };
  const faultOf = (f) => FAULTS[f.kind] ?? (() => { throw new Error(`모르는 장애 종류: ${f.kind}`); })();

  /** 일지 한 줄을 되돌린다. 여러 번 해도 결과가 같다 */
  const UNDO = {
    scale: (s) => scale(s.ns, s.name, s.replicas),
    async resume(s) {
      const pid = await processes.pidOf(s.containerId).catch(() => '');
      // 컨테이너가 이미 없어졌으면 깨울 것이 없다
      if (!pid) return;
      const pids = await processes.pidsOf(pid);
      await processes.signal(pids, 'CONT');
      const states = await processes.states(pids);
      if (states.some((x) => x === 'T')) throw new Error(`깨운 뒤에도 멈춘 프로세스가 있다: ${states.join('')}`);
    },
    'kafka-unpause': (s) => kc(s.ns, ['annotate', 'kafka', name(s.name), 'strimzi.io/pause-reconciliation-', '--overwrite']),
    'sim-clear': (s) => inSimulator(s.ns, "{ method: 'DELETE', headers: { authorization: auth } }"),
    'db-allow': (s) => { if (!DB_NAME.test(s.db)) throw new Error('DB 이름이 틀렸다'); return sql('postgres', `alter database ${s.db} with allow_connections true`); },
    'db-unlock': () => sql('postgres', `select count(pg_terminate_backend(pid)) from pg_stat_activity where application_name = '${LOCK_APP}'`),
    'kill-benchmark': async (s) => kc(s.ns, ['exec', (await livePod(s.ns, s.name)).name, '--', 'sh', '-c', "pkill -f '[v]alkey-benchmark'; sleep 1; ! pgrep -f '[v]alkey-benchmark' >/dev/null"]),
    async 'redis-restore'(s) {
      await redis(s.ns, s.name, ['EVAL', `for i=1,tonumber(ARGV[1]) do redis.call('DEL', '${FILL_PREFIX}'..i) end return 1`, '0', String(s.keys)]);
      await redis(s.ns, s.name, ['CONFIG', 'SET', 'maxmemory', s.maxmemory]);
    },
    async 'scrape-allow'(s) {
      // 파드가 다시 떴으면 새 파드의 주석은 처음 값이다
      if (!(await kc(s.ns, ['get', 'pod', s.pod, '--ignore-not-found', '-o', 'name'])).trim()) return;
      await kc(s.ns, ['annotate', 'pod', s.pod, 'prometheus.io/scrape=true', '--overwrite']);
    },
    'delete-deployment': (s) => kc(s.ns, ['delete', 'deploy', name(s.name), '--ignore-not-found', '--wait=true']),
    async 'redis-failback'(s) {
      await scale(s.ns, s.name, s.replicas);
      await until(`${s.name} 준비`, 60, async () => { try { await livePod(s.ns, s.name); return true; } catch { return false; } });
      const promoted = (await infoValue(s.ns, REPLICA, 'replication', 'role').catch(() => null)) === 'master';
      const onReplica = (await serviceSelector(s.ns, s.name))['app.kubernetes.io/name'] === REPLICA;
      if (promoted && onReplica) {
        // 새로 뜬 옛 주 노드는 비어 있다. 승격된 쪽의 내용을 다 받은 뒤에만 주소를 되돌린다
        const { ip } = await livePod(s.ns, REPLICA);
        await redis(s.ns, s.name, ['REPLICAOF', ip, '6379']);
        await until('옛 주 노드 맞추기', 60, () => replicaInSync(s.ns, s.name));
        await redis(s.ns, s.name, ['REPLICAOF', 'NO', 'ONE']);
      }
      await setSelector(s.ns, s.name, s.selector);
    },
    'service-selector': (s) => setSelector(s.ns, s.name, s.selector),
    async runbook(s) {
      const r = await runbook(s.ns, s.preset, s.eventId);
      if (r.exitCode !== 0) throw new Error(`${s.preset} 끝 코드 ${r.exitCode}`);
      return r;
    },
    'delete-rbac': (s) => {
      if (!['serviceaccount', 'clusterrole', 'clusterrolebinding'].includes(s.kind) || !s.name.startsWith('gd-')) throw new Error(`이 도구가 만든 권한이 아니다: ${s.kind} ${s.name}`);
      return kc('observability', ['delete', s.kind, name(s.name), '--ignore-not-found']);
    },
    'delete-service': (s) => kc(s.ns, ['delete', 'svc', name(s.name), '--ignore-not-found']),
    'delete-secret': (s) => kc(s.ns, ['delete', 'secret', name(s.name), '--ignore-not-found']),
    'delete-configmap': (s) => kc(s.ns, ['delete', 'configmap', name(s.name), '--ignore-not-found']),
    async env(s) {
      await kc(s.ns, ['set', 'env', `deploy/${name(s.name)}`, ...Object.entries(s.values).map(([k, v]) => (v === null ? `${k}-` : `${k}=${v}`))]);
      await kc(s.ns, ['rollout', 'status', `deploy/${s.name}`, '--timeout=300s'], { timeout: 320_000 });
    },
    'prometheus-config': async (s) => kc('observability', ['patch', 'configmap', 'prometheus-config', '--type=merge', '-p', JSON.stringify({ data: s.data })]),
  };

  return {
    stage, now, sleep, guard, preflight, sample, rules, notifications,
    inject: async (f, journal) => faultOf(f).inject(f, journal),
    prove: async (f, handle) => faultOf(f).prove(f, handle),
    undo: async (step) => {
      const f = UNDO[step.op];
      if (!f) throw new Error(`되돌리는 법을 모르는 단계: ${step.op}`);
      return f(step);
    },
    async recovered(spec) {
      const bad = [];
      for (const w of spec.watch) {
        const d = await deployment(w.ns, w.name).catch(() => null);
        if (!d) bad.push(`${w.name} 읽지 못함`);
        else if (!(d.spec.replicas > 0) || d.status?.readyReplicas !== d.spec.replicas || d.status?.updatedReplicas !== d.spec.replicas) bad.push(`${w.name} ${d.status?.readyReplicas ?? 0}/${d.spec.replicas}`);
      }
      return { ok: bad.length === 0, evidence: bad.length ? bad.join(', ') : '지켜본 배포가 모두 준비됐다' };
    },
    // 무대 준비(gameday-stage.mjs)가 쓰는 부품
    /** 다이제스트로만 받아 둔 이미지에 이름표를 붙인다. 이 PC에 없으면 던진다(내려받지 않는다) */
    async tagImage(digest, tag) {
      const id = (await rawDocker(['images', '--no-trunc', '--digests', '--format', '{{.Digest}} {{.ID}}'])).split('\n').find((l) => l.startsWith(`${digest} `))?.split(' ')[1];
      if (!id) throw new Error(`받아 둔 이미지가 없다: ${tag}`);
      await rawDocker(['tag', id, tag]);
    },
    kc, deployment, serviceSelector, setSelector, faultKinds: Object.keys(FAULTS), undoOps: Object.keys(UNDO),
  };
}
