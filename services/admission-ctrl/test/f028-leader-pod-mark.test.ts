// F-02-8(OPS-300) admission-ctrl 리더 파드 표시의 단위 시험.
// 리더가 되면 자기 파드에 role=leader 라벨과 controller.kubernetes.io/pod-deletion-cost: "1000" 주석을 PATCH하고,
// 리더를 놓으면 두 값을 null로 지운다. 실패는 5초 뒤 다시 시도하고, stop()은 지우기를 기다린다.
// 정본: ADR-0131(리더가 pod-deletion-cost를 달고 놓을 때 지운다), ADR-0182(Lease 15초·갱신 5초·10초),
// docs/infra.md §8(리더 라벨 권한 범위), 계획 docs/review/plans/F-02-8.md §4.2.
// 구현 계약(이 시험이 정한다): src/modules/leader/adapters/leader-pod-mark.ts의 LeaderPodMark.
//   new LeaderPodMark({ env, request?, readFile?, sleep? }) — request는 시험 가짜 HTTPS 부르기, readFile은 서비스 계정 토큰·CA 읽기.
//   .enabled — PEAKET_LEADER_POD_MARK=1일 때만 참.
//   .leaderChanged(leader) — 원하는 상태가 반영될 때까지 5초 간격으로 다시 시도하고, 반영되면 끝난다.
//   .stop() — 재시도를 멈추고 진행 중인 지우기를 기다린다. start.ts가 elector.stop() 뒤에 부른다.
// 시험 이름: F028 ④(계획 §5). 실제 kind 교체는 tools/local/e2e/f028-leader-swap.e2e.mjs가 본다.
import { describe, expect, test } from 'vitest';
import { LeaderPodMark } from '../src/modules/leader/adapters/leader-pod-mark.js';

const POD = 'admission-ctrl-7f9c8d6b5-x2m4q';
const NAMESPACE = 'queue';
const API_HOST = '10.96.0.1';
// https 기본 포트 443은 WHATWG URL이 정규화해 u.port가 ''가 된다(제품은 https://<host>:443으로 실제 443에 연결한다).
// 그대로 443을 기대하면 정상 구현도 u.port === '443'을 만족할 수 없다. KUBERNETES_SERVICE_PORT가 URL에 실제로 쓰이는지
// 검증하려면 비기본 포트를 쓴다.
const API_PORT = '6443';
const TOKEN = 'test-service-account-token';
const CA = 'test-ca';
const DELETE_COST = 'controller.kubernetes.io/pod-deletion-cost';

const BASE_ENV: Record<string, string | undefined> = {
  PEAKET_LEADER_POD_MARK: '1',
  PEAKET_POD: POD,
  POD_NAMESPACE: NAMESPACE,
  KUBERNETES_SERVICE_HOST: API_HOST,
  KUBERNETES_SERVICE_PORT: API_PORT,
};

const LEADER_WRITE = { metadata: { labels: { role: 'leader' }, annotations: { [DELETE_COST]: '1000' } } } as const;
const RELEASE_WRITE = { metadata: { labels: { role: null }, annotations: { [DELETE_COST]: null } } } as const;

interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

interface RequestArg {
  readonly url: string;
  readonly method: 'PATCH';
  readonly headers: Record<string, string>;
  readonly body: string;
}

type Request = (req: RequestArg) => Promise<{ statusCode: number }>;

const readFile = (path: string): string => (path.endsWith('/token') ? TOKEN : CA);

/** 시험용 표시기. request·sleep·readFile은 가짜를 넣어 네트워크·시계 없이 돈다 */
function make(o: { env?: Record<string, string | undefined>; request?: Request; sleep?: (ms: number) => Promise<void> } = {}) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const mark = new LeaderPodMark({
    env: { ...BASE_ENV, ...o.env },
    readFile,
    request:
      o.request ??
      (async (req) => {
        calls.push({ url: req.url, method: req.method, headers: { ...req.headers }, body: req.body });
        return { statusCode: 200 };
      }),
    sleep:
      o.sleep ??
      (async (ms) => {
        sleeps.push(ms);
      }),
  });
  return { mark, calls, sleeps };
}

function callOf(req: RequestArg): Call {
  return { url: req.url, method: req.method, headers: { ...req.headers }, body: req.body };
}

describe('F028 ④ 리더 파드 표시', () => {
  test('F028 ④ 리더가 되면 자기 파드에 role=leader·pod-deletion-cost=1000을 정확한 경로·본문·헤더로 PATCH한다', async () => {
    const h = make();
    await h.mark.leaderChanged(true);

    expect(h.mark.enabled).toBe(true);
    expect(h.calls).toHaveLength(1);
    const call = h.calls[0]!;
    const u = new URL(call.url);
    expect(u.protocol).toBe('https:');
    expect(u.hostname).toBe(API_HOST);
    // 443이면 URL이 기본 포트를 정규화해 ''가 된다. 비기본 포트로 KUBERNETES_SERVICE_PORT 사용을 본다(위 주석)
    expect(u.port).toBe(API_PORT);
    expect(u.pathname).toBe(`/api/v1/namespaces/${NAMESPACE}/pods/${POD}`);
    expect(call.method).toBe('PATCH');
    expect(call.headers['content-type']).toBe('application/merge-patch+json');
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(call.body)).toEqual(LEADER_WRITE);
    // 성공했으면 다시 시도하지 않는다
    expect(h.sleeps).toEqual([]);
  });

  test('F028 ④ PATCH가 실패하면 5초 뒤 같은 본문으로 다시 시도하고, 성공하면 끝난다', async () => {
    const calls: Call[] = [];
    const sleeps: number[] = [];
    let attempts = 0;
    const mark = new LeaderPodMark({
      env: BASE_ENV,
      readFile,
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
      request: async (req: RequestArg) => {
        calls.push(callOf(req));
        attempts += 1;
        return { statusCode: attempts === 1 ? 500 : 200 };
      },
    });

    await mark.leaderChanged(true);
    expect(attempts).toBe(2);
    expect(sleeps).toEqual([5_000]);
    expect(calls[1]).toEqual(calls[0]);
  });

  test('F028 ④ 리더를 놓으면 두 값을 null로 지운다', async () => {
    const h = make();
    await h.mark.leaderChanged(true);
    await h.mark.leaderChanged(false);

    expect(h.calls).toHaveLength(2);
    const u = new URL(h.calls[1]!.url);
    expect(u.pathname).toBe(`/api/v1/namespaces/${NAMESPACE}/pods/${POD}`);
    expect(h.calls[1]!.headers['content-type']).toBe('application/merge-patch+json');
    expect(JSON.parse(h.calls[1]!.body)).toEqual(RELEASE_WRITE);
  });

  test('F028 ④ stop()은 진행 중인 지우기를 기다린 뒤 끝난다', async () => {
    const calls: Call[] = [];
    let started!: () => void;
    let release!: () => void;
    const startedP = new Promise<void>((r) => {
      started = r;
    });
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let n = 0;
    const mark = new LeaderPodMark({
      env: BASE_ENV,
      readFile,
      sleep: async () => undefined,
      request: async (req: RequestArg) => {
        calls.push(callOf(req));
        n += 1;
        if (n === 2) {
          started();
          await gate;
        }
        return { statusCode: 200 };
      },
    });

    await mark.leaderChanged(true);
    const clearing = mark.leaderChanged(false);
    await startedP;
    let stopped = false;
    const stopping = mark.stop().then(() => {
      stopped = true;
    });
    // 지우기 요청이 끝나기 전에는 stop()이 끝나지 않는다
    await Promise.resolve();
    expect(stopped).toBe(false);
    release();
    await Promise.all([clearing, stopping]);
    expect(stopped).toBe(true);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1]!.body)).toEqual(RELEASE_WRITE);
  });

  test('F028 ④ IR-13 리더 PATCH가 진행 중일 때 stop()이 해제 PATCH를 보내고 기다린다', async () => {
    const calls: Call[] = [];
    let leaderStarted!: () => void;
    let releaseLeader!: () => void;
    let releaseStarted!: () => void;
    let releaseRelease!: () => void;
    const leaderStartedP = new Promise<void>((r) => {
      leaderStarted = r;
    });
    const leaderGate = new Promise<void>((r) => {
      releaseLeader = r;
    });
    const releaseStartedP = new Promise<void>((r) => {
      releaseStarted = r;
    });
    const releaseGate = new Promise<void>((r) => {
      releaseRelease = r;
    });
    const mark = new LeaderPodMark({
      env: BASE_ENV,
      readFile,
      sleep: async () => undefined,
      request: async (req: RequestArg) => {
        calls.push(callOf(req));
        if (calls.length === 1) {
          leaderStarted();
          await leaderGate;
        } else if (calls.length === 2) {
          releaseStarted();
          await releaseGate;
        }
        return { statusCode: 200 };
      },
    });

    const leading = mark.leaderChanged(true);
    await leaderStartedP;
    // elector.stop()이 부르는 해제 요청. 아직 리더 PATCH가 진행 중이라 차례를 기다린다
    const releasing = mark.leaderChanged(false);
    let stopped = false;
    const stopping = mark.stop().then(() => {
      stopped = true;
    });

    releaseLeader();
    await leading;
    // 고친 구현은 여기서 해제 PATCH를 시작한다. 리뷰 전 구현은 #stopping이 먼저 서서 해제를 건너뛴다
    const firstSettled = await Promise.race([releaseStartedP.then(() => 'release'), stopping.then(() => 'stop')]);
    expect(firstSettled).toBe('release');
    expect(stopped).toBe(false);

    releaseRelease();
    await Promise.all([releasing, stopping]);
    expect(stopped).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.method).toBe('PATCH');
    expect(JSON.parse(calls[1]!.body)).toEqual(RELEASE_WRITE);
  });

  test('F028 ④ PEAKET_LEADER_POD_MARK가 없으면 아무것도 하지 않는다(플래그 없는 기존 배포)', async () => {
    const h = make({ env: { PEAKET_LEADER_POD_MARK: undefined } });
    expect(h.mark.enabled).toBe(false);
    await h.mark.leaderChanged(true);
    await h.mark.leaderChanged(false);
    await h.mark.stop();
    expect(h.calls).toHaveLength(0);
    expect(h.sleeps).toEqual([]);
  });
});
