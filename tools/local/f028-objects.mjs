// F-02-8(OPS-300) kind 무대의 순수 객체·helm 인자·합성 회차 시드(계획 docs/review/plans/F-02-8.md §4.4).
// cluster.mjs f028이 이 모듈로 네임스페이스 f028·Valkey 8.1·Secret admission-ctrl-secrets를 만들고,
// e2e가 f028Seed의 valkey-cli 명령으로 합성 회차 하나만 심는다. 실제 회차 데이터는 건드리지 않는다.
// 정본: ADR-0182(Lease 15초·갱신 5초), ADR-0365 결정 3(헤드리스 Service 이름),
// docs/features/queue-admission.md §5(Q-T33 batch_done 모양: 로비 `1:40:1`, 게시 `pub:lobby` 뒤 8초),
// services/admission-ctrl/test-int/leader-store.int.test.ts의 Q-T33·TICK_LUA.
import { join } from 'node:path';

const DAY_MS = 86_400_000;

/** kind 무대 하나의 값(계획 §4.4). 전용 클러스터·네임스페이스·릴리스·이미지·합성 회차 이름 */
export const F028 = Object.freeze({
  cluster: 'lane-obs-f028',
  gatewayBasePort: 18741,
  kubeconfig: '.cache/peaket-tools/kubeconfig-lane-obs-f028',
  namespace: 'f028',
  release: 'f028-admission-ctrl',
  eventId: 'f028-swap',
  controlPort: 50061,
  appPort: 8080,
  managementPort: 9464,
  imageRepository: 'peaket/admission-ctrl',
  imageTag: 'local',
  image: 'peaket/admission-ctrl:local',
  valkeyImage: 'valkey/valkey:8.1-alpine',
  chart: 'deploy/charts/peaket-service',
  workloadValues: 'deploy/workloads/admission-ctrl/values.yaml',
  valuesFile: 'deploy/envs/local/f028-admission-ctrl.yaml',
  dockerfile: 'services/admission-ctrl/Dockerfile',
});

/** Valkey Service가 쓰는 파드 라벨(Deployment selector·template·Service selector가 같아야 한다) */
const VALKEY_LABELS = Object.freeze({ 'app.kubernetes.io/name': 'valkey' });

/**
 * f028 무대 객체(F-02-8). 호출마다 새 객체·새 배열을 돌려준다(앞 호출의 수정이 다음 호출에 남지 않는다).
 * 순서: Namespace → Valkey Service → Valkey Deployment → Secret. cluster.mjs가 Namespace부터 적용한다.
 */
export function f028Objects() {
  return [
    {
      apiVersion: 'v1',
      kind: 'Namespace',
      metadata: { name: F028.namespace, labels: { 'app.kubernetes.io/part-of': 'peaket' } },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'valkey', namespace: F028.namespace, labels: { ...VALKEY_LABELS } },
      spec: { selector: { ...VALKEY_LABELS }, ports: [{ name: 'redis', port: 6379, targetPort: 6379 }] },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'valkey', namespace: F028.namespace, labels: { ...VALKEY_LABELS } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { ...VALKEY_LABELS } },
        template: {
          metadata: { labels: { ...VALKEY_LABELS } },
          spec: {
            containers: [
              {
                name: 'valkey',
                image: F028.valkeyImage,
                ports: [{ name: 'redis', containerPort: 6379 }],
                // 시험 무대는 재시작해도 같은 상태가 남지 않게 영속화를 끈다. 리더 Lease·serving은 e2e가 심는다
                args: ['valkey-server', '--save', '', '--appendonly', 'no'],
                resources: { requests: { cpu: '50m', memory: '64Mi' }, limits: { memory: '256Mi' } },
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: { name: 'admission-ctrl-secrets', namespace: F028.namespace },
      type: 'Opaque',
      stringData: { PEAKET_QUEUE_REDIS_URL: 'redis://valkey.f028.svc.cluster.local:6379' },
    },
  ];
}

/** 공용 차트로 admission-ctrl 3복제를 올리는 helm 인자(계획 §4.4) */
export function f028HelmArgs(repo) {
  return [
    'upgrade',
    '--install',
    F028.release,
    join(repo, 'deploy', 'charts', 'peaket-service'),
    '--namespace',
    F028.namespace,
    '-f',
    join(repo, 'deploy', 'workloads', 'admission-ctrl', 'values.yaml'),
    '-f',
    join(repo, 'deploy', 'envs', 'local', 'f028-admission-ctrl.yaml'),
    '--wait',
    '--timeout',
    '300s',
  ];
}

const EVENT_ID = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

/**
 * 합성 회차 하나를 심는 valkey-cli 명령(계획 §4.4). 이전 실행이 남긴 합성 회차 상태만 지우고 다시 심는다.
 * - q:{admission}:events 점수는 판매 종료 + 1일(= startsAtMs)이다. now + 2일 시작, 판매 종료는 now + 1일이라 미래다
 *   (리더는 now >= saleEndOf(plan)이면 회차를 건너뛴다, domain/plan.ts).
 * - cfg는 오픈 1분 전·lobbyShuffle=1·openBatch=0이고, batch_done의 로비 표시(1:40:1)와 게시(pub:lobby, 9초 전)가
 *   8초 분산 창을 지나 serving이 첫 주기부터 전진한다(Q-T33). seq=100000이 발급 번호 상한이다.
 * 반환: { eventId, nowMs, commands: [{ key, args }] }. 인자는 바꾸지 않는다.
 */
export function f028Seed(input) {
  const { eventId, nowMs } = input ?? {};
  if (typeof eventId !== 'string' || eventId.length > 63 || !EVENT_ID.test(eventId)) {
    throw new Error('eventId는 DNS-1123 회차 이름(소문자·숫자·-, 63자 안)이다');
  }
  if (!Number.isInteger(nowMs) || nowMs < 1) throw new Error('nowMs는 1 이상 정수 시각(ms)이다');

  const events = 'q:{admission}:events';
  const ev = `q:{event:${eventId}}`;
  const startsAtMs = nowMs + 2 * DAY_MS;
  const saleEndMs = startsAtMs - DAY_MS;
  const opensAtMs = nowMs - 60_000;
  return {
    eventId,
    nowMs,
    commands: [
      // 이전 실행이 남긴 합성 회차만 지운다(실제 회차는 건드리지 않는다)
      { key: events, args: ['ZREM', events, eventId] },
      { key: `${ev}:cfg`, args: ['DEL', `${ev}:cfg`] },
      { key: `${ev}:batch_done`, args: ['DEL', `${ev}:batch_done`] },
      { key: `${ev}:seq`, args: ['DEL', `${ev}:seq`] },
      {
        key: `${ev}:serving`,
        args: [
          'DEL',
          `${ev}:serving`,
          `${ev}:serving_log`,
          `${ev}:leader`,
          `${ev}:ctl`,
          `${ev}:notice`,
          `${ev}:removed`,
          `${ev}:skipped`,
          `${ev}:calls`,
          `${ev}:call_req`,
          `${ev}:slots`,
          `${ev}:soon`,
          `${ev}:soon_at`,
          `${ev}:soon_first`,
          `${ev}:epoch`,
        ],
      },
      // 진행 중인 회차 목록(점수 = 판매 종료 + 1일 = startsAtMs)
      { key: events, args: ['ZADD', events, String(saleEndMs + DAY_MS), eventId] },
      // 일정 사본: 오픈은 과거, 시작은 now + 2일(판매 종료 now + 1일이 미래)
      {
        key: `${ev}:cfg`,
        args: ['HSET', `${ev}:cfg`, 'opensAtMs', String(opensAtMs), 'startsAtMs', String(startsAtMs), 'lobbyShuffle', '1', 'openBatch', '0'],
      },
      // 로비 묶음 표시와 게시(8초 분산 창을 지난 9초 전). 첫 전진 문이 serving을 막지 않는다
      {
        key: `${ev}:batch_done`,
        args: ['HSET', `${ev}:batch_done`, 'lobby', '1:40:1', 'pub:lobby', String(nowMs - 9_000)],
      },
      // 발급 번호 상한
      { key: `${ev}:seq`, args: ['SET', `${ev}:seq`, '100000'] },
    ],
  };
}
