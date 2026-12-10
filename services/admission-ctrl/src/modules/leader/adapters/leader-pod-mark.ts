// 리더 파드 표시(F-02-8, OPS-300, ADR-0131·0182). 리더가 되면 자기 파드에 role=leader 라벨과
// controller.kubernetes.io/pod-deletion-cost: "1000" 주석을 PATCH하고, 리더를 놓으면 두 값을 null로 지운다.
// 환경 PEAKET_LEADER_POD_MARK=1일 때만 켠다(차트의 service.leaderPodMark). PEAKET_POD·POD_NAMESPACE와
// 서비스 계정 토큰·CA를 읽는다. 실패는 5초 뒤 같은 본문으로 다시 시도하고, stop()은 진행 중인 지우기를 기다린다.
// 리더 전용 Service(admission-ctrl-control)가 이 라벨을 고르므로 지우기가 늦어도 제어 명령은 리더가 아닌 파드에서
// Lease·세대를 다시 확인해 거절한다(가용성만 잠깐 떨어진다). 파드 이름은 런타임에 정해져 RBAC의 resourceNames로 좁힐 수 없다.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const TOKEN_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/token';
const CA_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt';
/** 표시가 반영되지 않았을 때 다시 시도하는 간격(계획 §4.2) */
export const LEADER_POD_MARK_RETRY_MS = 5_000;
/** 리더 파드를 먼저 지우지 않게 하는 주석(ADR-0131). ReplicaSet의 축출 순서 힌트다 */
export const POD_DELETION_COST = 'controller.kubernetes.io/pod-deletion-cost';
const LEADER_WRITE = JSON.stringify({ metadata: { labels: { role: 'leader' }, annotations: { [POD_DELETION_COST]: '1000' } } });
const RELEASE_WRITE = JSON.stringify({ metadata: { labels: { role: null }, annotations: { [POD_DELETION_COST]: null } } });

/** 쿠버네티스 API에 보내는 파드 merge patch 하나 */
export interface PodPatchRequest {
  readonly url: string;
  readonly method: 'PATCH';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** API 서버 CA(https일 때만). 시험 가짜 부르기는 무시한다 */
  readonly ca?: string;
}

export interface LeaderPodMarkOptions {
  /** 이 서비스의 환경 값(시작 파일은 process.env, 합본은 서비스 환경 파일) */
  env: Record<string, string | undefined>;
  /** API 부르기(기본 https). 시험은 가짜를 넣어 네트워크 없이 돈다 */
  request?: (req: PodPatchRequest) => Promise<{ statusCode: number }>;
  /** 서비스 계정 토큰·CA 읽기(기본 readFileSync). 시험은 가짜를 넣는다 */
  readFile?: (path: string) => string;
  /** 다시 시도 전 기다리기(기본 5초). 시험은 가짜 시계를 넣는다 */
  sleep?: (ms: number) => Promise<void>;
}

/** 기본 API 부르기: 응답 상태만 돌려준다(본문은 쓰지 않는다). 실패·시간 초과는 던져 다시 시도하게 한다 */
function kubernetesRequest(req: PodPatchRequest): Promise<{ statusCode: number }> {
  return new Promise((resolve, reject) => {
    const url = new URL(req.url);
    const mod = url.protocol === 'https:' ? https : http;
    const call = mod.request(
      url,
      {
        method: req.method,
        headers: { ...req.headers, 'content-length': String(Buffer.byteLength(req.body)) },
        timeout: 5_000,
        ...(url.protocol === 'https:' && req.ca ? { ca: req.ca } : {}),
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ statusCode: res.statusCode ?? 0 }));
        res.on('error', reject);
      },
    );
    call.on('timeout', () => call.destroy(new Error('쿠버네티스 API 시간 초과')));
    call.on('error', reject);
    call.end(req.body);
  });
}

export class LeaderPodMark {
  /** PEAKET_LEADER_POD_MARK=1이고 파드·네임스페이스·API 주소를 알 때만 참이다(플래그 없는 기존 배포는 아무것도 안 한다) */
  readonly enabled: boolean;
  readonly #url: string | undefined;
  readonly #request: (req: PodPatchRequest) => Promise<{ statusCode: number }>;
  readonly #readFile: (path: string) => string;
  readonly #sleep: (ms: number) => Promise<void>;
  /** 원하는 상태의 판. 새 요청이 오면 옛 재시도는 다음 바퀴에서 멈춘다 */
  #version = 0;
  #stopping = false;
  /** 차례대로 적용한다(리더→해제가 겹쳐도 마지막 원하는 상태가 남는다) */
  #chain: Promise<void> = Promise.resolve();
  #pending: Promise<void> | undefined;
  #ca: string | undefined;

  constructor(o: LeaderPodMarkOptions) {
    const host = o.env.KUBERNETES_SERVICE_HOST;
    const pod = o.env.PEAKET_POD;
    const namespace = o.env.POD_NAMESPACE;
    const port = o.env.KUBERNETES_SERVICE_PORT ?? '443';
    const url =
      host && pod && namespace
        ? `https://${host}:${port}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}`
        : undefined;
    this.#url = o.env.PEAKET_LEADER_POD_MARK === '1' ? url : undefined;
    this.enabled = this.#url !== undefined;
    this.#request = o.request ?? kubernetesRequest;
    this.#readFile = o.readFile ?? ((path) => readFileSync(path, 'utf8'));
    this.#sleep = o.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * 원하는 리더 상태를 파드에 반영한다. 반영될 때까지 5초 간격으로 다시 시도하고, 반영되면 끝난다.
   * 새 요청이 끼어들면 옛 요청은 다음 바퀴에서 멈추고 마지막 요청만 반영한다.
   */
  leaderChanged(leader: boolean): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    const version = ++this.#version;
    const run = this.#chain.then(() => {
      // 새 표시는 stop()이 막는다. 다만 이미 요청된 해제(false)는 stop 뒤에도 보내야 한다(IR-13):
      // 리더 PATCH가 진행 중일 때 elector.stop()이 부른 해제 요청을 #stopping이 먼저 서서 잃지 않는다
      if (this.#version !== version) return;
      if (this.#stopping && leader) return;
      return this.#apply(leader, version);
    });
    this.#chain = run.catch(() => undefined);
    this.#pending = run;
    return run.finally(() => {
      if (this.#pending === run) this.#pending = undefined;
    });
  }

  /**
   * 새 표시를 멈추고 진행 중인 PATCH를 기다린다. 마지막 원하는 상태가 해제(leaderChanged(false))면
   * 차례가 온 뒤 해제 PATCH를 보내고 그 완료까지 기다린다(IR-13). start.ts가 elector.stop() 뒤에 부른다
   */
  async stop(): Promise<void> {
    this.#stopping = true;
    await this.#pending;
  }

  async #apply(leader: boolean, version: number): Promise<void> {
    const body = leader ? LEADER_WRITE : RELEASE_WRITE;
    for (;;) {
      // 해제는 종료 중에도 보낸다. 표시는 stop() 뒤에 보내지 않는다. 새 요청(version)이 오면 이 차례는 끝난다
      if (this.#version !== version) return;
      if (this.#stopping && leader) return;
      try {
        const ca = this.#caOf();
        const res = await this.#request({
          url: this.#url!,
          method: 'PATCH',
          headers: {
            'content-type': 'application/merge-patch+json',
            authorization: `Bearer ${this.#readFile(TOKEN_PATH).trim()}`,
          },
          body,
          ...(ca === undefined ? {} : { ca }),
        });
        if (res.statusCode >= 200 && res.statusCode < 300) return;
      } catch {
        // 응답 코드가 실패거나 부르기가 던졌다. 같은 본문으로 다시 시도한다
      }
      // 종료 중에는 한 번만 시도한다(멈추지 못한 해제가 stop()을 영원히 붙잡지 않게). 그 밖에는 5초 뒤 다시 시도한다
      if (this.#version !== version || this.#stopping) return;
      await this.#sleep(LEADER_POD_MARK_RETRY_MS);
    }
  }

  /** CA는 처음 필요할 때 한 번 읽는다(토큰은 돌려 바뀌므로 시도마다 읽는다). 읽지 못하면 기본 신뢰 저장소를 쓴다 */
  #caOf(): string | undefined {
    if (this.#ca === undefined) {
      try {
        this.#ca = this.#readFile(CA_PATH);
      } catch {
        this.#ca = '';
      }
    }
    return this.#ca || undefined;
  }
}
