// 후보 모드·패턴·레코드 이름 규칙(F-04-21-consume, 계획 §3.2·§3.4). 계약(Zod·Avro) 해석은 소비 어댑터가 맡는다.
import type { ReassessMode, ReassessPattern } from './reassess-ports.js';

export const REASSESS_PATTERNS: readonly ReassessPattern[] = ['DEVICE_SHARE', 'BEHAVIOR_REPLAY'];
export const REASSESS_MODES: readonly ReassessMode[] = ['OFF', 'SHADOW', 'ENFORCE'];

export const isReassessPattern = (v: unknown): v is ReassessPattern => typeof v === 'string' && (REASSESS_PATTERNS as readonly string[]).includes(v);
export const isReassessMode = (v: unknown): v is ReassessMode => typeof v === 'string' && (REASSESS_MODES as readonly string[]).includes(v);

/** BOT_LEVEL 값에서 reassessMode를 읽는다. 값이 없거나 틀리면 SHADOW다(docs/streaming.md 420행) */
export function reassessModeOf(value: unknown): ReassessMode {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'SHADOW';
  const mode = (value as { reassessMode?: unknown }).reassessMode;
  return isReassessMode(mode) ? mode : 'SHADOW';
}

/** 후보 레코드의 짧은 이름과 전체 이름. 그 밖의 레코드는 거절한다 */
export function isCandidateRecord(name: string): boolean {
  return name === 'TrustCandidate' || name === 'peaket.telemetry.TrustCandidate';
}
