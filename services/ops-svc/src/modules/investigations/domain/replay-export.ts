// F-04-16 조사 원천 리플레이 파일의 순수 계산(서버 몫, LCH-320).
// 정본: docs/features/forensic-replay.md §4.3(한도)·§6.7.1(시간창·기본값)·§6.7.8(경로),
// docs/api/openapi.yaml getOpsFraudCaseReplayExport.
// 저장소·HTTP·시계를 모른다. 컨트롤러·응용 서비스·시험이 같은 값을 쓰도록 계산만 둔다.
import type { InvestigationReplayRead } from './ports.js';

/** 시간창은 1ms 이상 30분 [가정] 이하다(forensic-replay.md §4.3) */
export const REPLAY_WINDOW_MS = 1_800_000;
/** 기본 시간창: 판매 시작 10분 전(§6.7.1) */
export const REPLAY_DEFAULT_BEFORE_MS = 600_000;
/** 기본 시간창: 판매 시작 20분 뒤(§6.7.1) */
export const REPLAY_DEFAULT_AFTER_MS = 1_200_000;
/** 파일 크기 200MB [가정](§4.3). 서버는 넘는 파일을 내보내지 않는다 */
export const REPLAY_MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Arrow IPC 파일의 앞뒤 매직(파일 봉투). 열 해독은 F-04-17 몫이다 */
export const REPLAY_MAGIC = 'ARROW1';

/** 쿼리의 시간창. 둘 다 없으면 기본값이고, 둘 다 판매 시작 기준 밀리초(음수면 판매 시작 전)다 */
export interface ReplayWindowQuery {
  readonly fromMs?: number;
  readonly toMs?: number;
}

export type ReplayWindowProblem = 'NOT_INTEGER' | 'PAIR_REQUIRED' | 'END_NOT_AFTER_START' | 'TOO_LONG';

/** 계약의 fromMs·toMs 검증. null이면 올바르다. 오류 문구는 컨트롤러가 422 하나로 모은다 */
export function replayWindowProblem(w: ReplayWindowQuery): ReplayWindowProblem | null {
  const { fromMs, toMs } = w;
  if (fromMs === undefined && toMs === undefined) return null;
  if (fromMs === undefined || toMs === undefined) return 'PAIR_REQUIRED';
  if (!Number.isInteger(fromMs) || !Number.isInteger(toMs)) return 'NOT_INTEGER';
  if (toMs <= fromMs) return 'END_NOT_AFTER_START';
  if (toMs - fromMs > REPLAY_WINDOW_MS) return 'TOO_LONG';
  return null;
}

/** 기본 시간창(판매 시작 기준 밀리초): −10분 ~ +20분(§6.7.1) */
export function defaultReplayWindow(): { fromMs: number; toMs: number } {
  return { fromMs: -REPLAY_DEFAULT_BEFORE_MS, toMs: REPLAY_DEFAULT_AFTER_MS };
}

/** 검증을 마친 시간창. 둘 다 없으면 기본값이다 */
export function replayWindowOf(w: ReplayWindowQuery): { fromMs: number; toMs: number } {
  const problem = replayWindowProblem(w);
  if (problem) throw new RangeError(`replay window invalid: ${problem}`);
  return w.fromMs === undefined || w.toMs === undefined ? defaultReplayWindow() : { fromMs: w.fromMs, toMs: w.toMs };
}

/**
 * 관제 콘솔의 fetch만 받는다. 주소창·링크로 연 요청(Sec-Fetch-Mode: navigate)은 403이다(openapi 설명).
 * 같은 출처이거나, 운영처럼 화면(console.)과 API(ops-api.)의 호스트가 다르면 Origin이 정해 둔 콘솔 출처와 글자 그대로 같은 same-site 요청이다.
 * 다른 하위 도메인·다른 사이트의 요청은 거절한다(ADR-0544).
 */
export function replayFetchAllowed(headers: { mode?: string; site?: string; origin?: string }, consoleOrigin?: string): boolean {
  const mode = (headers.mode ?? '').toLowerCase();
  const site = (headers.site ?? '').toLowerCase();
  if ((mode === 'cors' || mode === 'same-origin') && site === 'same-origin') return true;
  return mode === 'cors' && site === 'same-site' && consoleOrigin !== undefined && headers.origin === consoleOrigin;
}

/**
 * 관제 콘솔 화면의 출처(PEAKET_OPS_CONSOLE_ORIGIN). 비면 undefined라 같은 출처만 받는다(닫힌 쪽).
 * 값이 출처 꼴(경로·끝 슬래시 없음)이 아니거나 https가 아니면 시작하지 않는다. http는 이 PC의 주소만 받는다.
 */
export function consoleOriginFromEnv(env: Record<string, string | undefined>): string | undefined {
  const raw = env.PEAKET_OPS_CONSOLE_ORIGIN?.trim();
  if (!raw) return undefined;
  let url: URL | undefined;
  try {
    url = new URL(raw);
  } catch {
    // 아래에서 한 번에 거절한다
  }
  const loopback = url !== undefined && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || url.origin !== raw || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) {
    throw new Error('PEAKET_OPS_CONSOLE_ORIGIN은 https 출처여야 한다(경로와 끝 슬래시 없이)');
  }
  return raw;
}

/** 원천이 돌려준 값(바이트·행 수·만료)을 한 모양으로 맞춘다. 행 수를 주지 않으면 0이다. */
export function replayReadOf(out: InvestigationReplayRead): { bytes: Uint8Array; rowCount: number } | 'EXPIRED' {
  if (out instanceof Uint8Array) return { bytes: out, rowCount: 0 };
  if ('expired' in out) return 'EXPIRED';
  return { bytes: out.bytes, rowCount: out.rowCount };
}

const latin1 = (bytes: Uint8Array, from: number, to: number): string =>
  Buffer.from(bytes.subarray(from, to)).toString('latin1');

/** 원천이 돌려준 파일의 봉투 검사. 앞뒤 ARROW1과 200MB 한도만 본다(열 해독은 화면 몫) */
export function replayFileIssue(bytes: Uint8Array): 'TOO_LARGE' | 'INVALID_ENVELOPE' | null {
  if (bytes.byteLength > REPLAY_MAX_FILE_BYTES) return 'TOO_LARGE';
  if (bytes.byteLength < 12) return 'INVALID_ENVELOPE';
  if (latin1(bytes, 0, 6) !== REPLAY_MAGIC || latin1(bytes, bytes.byteLength - 6, bytes.byteLength) !== REPLAY_MAGIC) {
    return 'INVALID_ENVELOPE';
  }
  return null;
}
