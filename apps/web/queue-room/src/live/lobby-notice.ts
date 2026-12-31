// 로비(SCR-007) ⑤ 운영 공지와 비상 처리 공지 읽기(ADR-0437, 계획 docs/review/plans/F-03-5-lobby.md D-1~D-3).
// - 운영 공지: 대기 상태 파일 구간 0의 banner(대기 화면·공연 상세와 같은 파일, ADR-0272 결정 1). 쿠키 없이·브라우저 캐시 없이 읽는다.
//   로비에 들어설 때 한 번, 그 뒤 보이는 탭만 60초 [가정] 하한(파일 pollHintMs가 크면 그 값) + 0~20% 지터. 숨긴 탭은 묻지 않고,
//   다시 보일 때 마지막 읽기에서 하한이 지났으면 바로 한 번. 참가 중과 오픈 1분 전 ~ 순서 발표 지연 전은 쉰다(로비 개방·오픈 순간 몰림에
//   더하지 않는다). 쉬었다 다시 읽을 때(참가 직후, 순서 발표 지연에 들어설 때)는 바로 묻지 않고 하한 + 지터 뒤에 읽는다.
// - 비상 처리 공지: 순서 발표 지연(delayed)에서만 셔플 검증 정보의 lobby.emergency를 20초 [가정] 하한 + 0~20% 지터로 읽는다.
//   invalidDisclosures에 emergency가 있으면 없는 것으로 본다.
// - 실패 규칙: 200에 값이 없거나 404면 지우고, 5xx·연결 실패·시간 한도·모양 틀림은 마지막 값을 둔다(처음이면 없음).
// 이 파일은 읽기와 때만 맡는다. 값을 화면 값에 싣는 일은 상태 기계(controller.ts)가 한다.
import type { Net, Reply } from './net.ts';
import { noticeTextOf, parseQueueState, type QueueState } from './queue-file.ts';

/** 보이는 탭의 운영 공지 읽기 하한(60초 [가정], D-2) */
export const LOBBY_NOTICE_FLOOR_MS = 60_000;
/** 순서 발표 지연 중 셔플 검증 정보 읽기 하한(20초 [가정], D-3) */
export const LOBBY_PROOF_FLOOR_MS = 20_000;
/** 숨긴 탭·쉬는 동안 다시 살피는 간격(이때 묻지는 않는다) */
const IDLE_CHECK_MS = 60_000;

/**
 * notice: 운영 공지만 읽는다(로비 버튼이 열리기 전·카운트다운) · delayed: 둘 다(순서 발표 지연) ·
 * quiet: 쉰다(참가 중, 오픈 1분 전 ~ 순서 발표 지연 전) · off: 아직 로비 화면이 아니다(처음 들어서면 바로 읽는다)
 */
export type LobbyNoticeMode = 'notice' | 'delayed' | 'quiet' | 'off';
type Gate = 'on' | 'rest' | 'off';

export interface LobbyNoticeDeps {
  net: Net;
  /** 구간 0 상태 파일 주소 */
  noticeUrl: string;
  /** 셔플 검증 정보 주소 */
  proofUrl: string;
  /** 이 기기 시계(밀리초) */
  now(): number;
  random(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  hidden(): boolean;
  /** 보이게 되거나 연결 상태가 바뀌면 부른다. 돌려준 함수로 끊는다 */
  onWake(cb: () => void): () => void;
  /** 지금 로비 단계에 맞는 읽기 방식 */
  mode(): LobbyNoticeMode;
  /** 운영 공지·비상 처리 공지 값이 바뀌었다 */
  onChange(): void;
}

export interface LobbyNotice {
  /** 읽기를 시작한다. 이미 같은 신호로 돌고 있으면 그대로 둔다 */
  ensure(signal: AbortSignal): void;
  /** 읽기를 멈춘다(대기 화면으로 넘어가면). 받은 값은 남긴다 */
  stop(): void;
  /** 단계가 바뀌었을 수 있다: 기다림을 깨워 다시 판단하게 한다 */
  kick(): void;
  /** 운영 공지 글(없으면 undefined) */
  banner(): string | undefined;
  /** 비상 처리 공지를 보일지 */
  emergency(): boolean;
}

/** 셔플 검증 정보 응답 → 비상 처리 공지 여부. 판단할 수 없으면(5xx·연결 실패·모양 틀림) null(직전 값 유지) */
export function emergencyOf(reply: Reply | null): boolean | null {
  if (!reply) return null;
  if (reply.status === 404) return false;
  if (reply.status !== 200 || typeof reply.body !== 'object' || reply.body === null) return null;
  const lobby = (reply.body as { lobby?: unknown }).lobby;
  if (lobby === null || lobby === undefined) return false;
  if (typeof lobby !== 'object') return null;
  const l = lobby as { emergency?: unknown; invalidDisclosures?: unknown };
  if (typeof l.emergency !== 'object' || l.emergency === null) return false;
  return !(Array.isArray(l.invalidDisclosures) && l.invalidDisclosures.includes('emergency'));
}

/**
 * 로비의 운영 공지·비상 처리 공지 읽기. 로비 단계(mode)와 탭 보임에 맞춰 읽는 때를 정하고,
 * 쉬는 동안 받은 값은 남긴다. 읽기 실패는 직전 값을 유지하고, 404·빈 값이면 지운다.
 */
export function createLobbyNotice(d: LobbyNoticeDeps): LobbyNotice {
  let banner: string | undefined;
  let emergency = false;
  let run: AbortController | null = null;
  let runSignal: AbortSignal | null = null;
  const kickers = new Set<() => void>();

  const set = (b: string | undefined, e: boolean) => {
    if (b === banner && e === emergency) return;
    banner = b;
    emergency = e;
    d.onChange();
  };
  const above = (ms: number) => ms * (1 + d.random() * 0.2);

  /** ms만큼 쉰다. 보이게 됨·연결 바뀜·kick·멈춤이면 일찍 깬다 */
  const nap = async (ms: number, sig: AbortSignal): Promise<void> => {
    const stop = new AbortController();
    const wake = () => stop.abort();
    const off = d.onWake(wake);
    kickers.add(wake);
    sig.addEventListener('abort', wake, { once: true });
    try {
      await d.sleep(Math.max(0, ms), stop.signal);
    } finally {
      off();
      kickers.delete(wake);
      sig.removeEventListener('abort', wake);
    }
  };

  /**
   * 한 가지 읽기의 주기. gate가 off면 기다리기만 하고, rest면 쉬었다가 다시 on이 되면 하한 + 지터 뒤에 읽는다(같은 때 들어선 사람이
   * 한꺼번에 묻지 않게). 쉰 적 없이 처음 on이 되면 바로 읽는다
   */
  async function cycle(sig: AbortSignal, gate: () => Gate, floor: () => number, read: () => Promise<void>): Promise<void> {
    let last: number | null = null;
    let next = 0;
    let resting = false;
    let wasHidden = false;
    while (!sig.aborted) {
      const g = gate();
      if (g !== 'on') {
        if (g === 'rest') resting = true;
        await nap(IDLE_CHECK_MS, sig);
        continue;
      }
      if (resting) {
        resting = false;
        next = Math.max(next, d.now() + above(floor()));
      }
      if (d.hidden()) {
        wasHidden = true;
        await nap(IDLE_CHECK_MS, sig);
        continue;
      }
      const now = d.now();
      // 다시 보이면 마지막 읽기에서 하한이 지났을 때만 바로 읽는다(지터를 기다리지 않는다)
      const due = wasHidden && last !== null && now - last >= floor() ? now : next;
      wasHidden = false;
      if (now >= due) {
        await read();
        if (sig.aborted) return;
        last = d.now();
        next = last + above(floor());
        continue;
      }
      await nap(due - now, sig);
    }
  }

  let pollHintMs = 0;
  const readNotice = async (sig: AbortSignal) => {
    let reply: Reply | null;
    try {
      reply = await d.net.getFile(d.noticeUrl, true, sig);
    } catch {
      reply = null;
    }
    if (sig.aborted || !reply) return;
    if (reply.status === 404) return show({}, sig);
    if (reply.status !== 200) return;
    const f = parseQueueState(reply.body);
    if (!f) return;
    pollHintMs = f.pollHintMs;
    show(f, sig);
  };
  /** 다음 안내 시각이 지나면 그 문장만 거둔다. 새 파일을 읽으러 가지는 않는다(모두가 그 시각에 몰린다) */
  let shown: Pick<QueueState, 'banner' | 'nextNotice'> = {};
  const show = (f: typeof shown, sig: AbortSignal) => {
    shown = f;
    set(noticeTextOf(f, d.now()), emergency);
    const leftMs = f.nextNotice ? f.nextNotice.atMs - d.now() : 0;
    if (leftMs <= 0) return;
    void d.sleep(leftMs, sig).then(() => {
      if (!sig.aborted && shown === f) set(noticeTextOf(f, d.now()), emergency);
    });
  };
  const readProof = async (sig: AbortSignal) => {
    let reply: Reply | null;
    try {
      reply = await d.net.getPublic(d.proofUrl, sig);
    } catch {
      reply = null;
    }
    if (sig.aborted) return;
    const e = emergencyOf(reply);
    if (e !== null) set(banner, e);
  };

  return {
    ensure(signal) {
      if (run && runSignal === signal && !run.signal.aborted) return;
      run?.abort();
      const own = new AbortController();
      run = own;
      runSignal = signal;
      if (signal.aborted) return own.abort();
      signal.addEventListener('abort', () => own.abort(), { once: true });
      const sig = own.signal;
      const noticeGate = (): Gate => {
        const m = d.mode();
        return m === 'notice' || m === 'delayed' ? 'on' : m === 'quiet' ? 'rest' : 'off';
      };
      const proofGate = (): Gate => {
        const m = d.mode();
        return m === 'delayed' ? 'on' : m === 'off' ? 'off' : 'rest';
      };
      void cycle(sig, noticeGate, () => Math.max(LOBBY_NOTICE_FLOOR_MS, pollHintMs), () => readNotice(sig));
      void cycle(sig, proofGate, () => LOBBY_PROOF_FLOOR_MS, () => readProof(sig));
    },
    stop() {
      run?.abort();
      run = null;
      runSignal = null;
    },
    kick() {
      for (const k of [...kickers]) k();
    },
    banner: () => banner,
    emergency: () => emergency,
  };
}
