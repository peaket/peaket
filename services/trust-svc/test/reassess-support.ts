// F-04-21-consume 시험 도구: 후보 합성, 없는 모듈을 단언으로 실패시키는 동적 가져오기.
// 시험은 구현 전 기준 트리에서 돈다. 새 모듈이 없으면 수집 실패가 아니라 단언 실패가 되어야 하므로
// 파일 URL 동적 가져오기(/* @vite-ignore */)로 받고 need()가 null을 실패로 만든다(계획 §6).
import { expect } from 'vitest';

export type ReassessPattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';
export type ReassessMode = 'OFF' | 'SHADOW' | 'ENFORCE';
export type IsolateResult = 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED';

export interface ReassessCandidate {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: ReassessPattern;
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
  readonly eventKey: string;
}

export interface ReassessVerdict {
  readonly eventId: string;
  readonly pid: string;
  readonly category: 'CHALLENGED';
  readonly action: 'CHALLENGE' | 'NONE';
  readonly shadow: boolean;
  readonly occurredAtMs: number;
  readonly eventKey: string;
}

export const PID = 'pid-reassess-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const EVENT = 'ev-f0421-consume';
export const AT_MS = Date.UTC(2026, 11, 6, 3, 0, 0);
export const KEY = (n: number): string => `0190f3a1-7c2e-7a00-8000-${String(n).padStart(12, '0')}`;
export const UUID = '0190f3a1-7c2e-7a00-8000-0000000000aa';

let seq = 0;

export function candidate(o: Partial<ReassessCandidate> = {}): ReassessCandidate {
  seq += 1;
  return {
    eventId: EVENT,
    pid: `${PID}-${seq}`,
    pattern: 'DEVICE_SHARE',
    evidenceCount: 5,
    windowStartMs: AT_MS - 60_000,
    detectedAtMs: AT_MS,
    eventKey: KEY(100 + seq),
    ...o,
  };
}

const MISSING = /Cannot find module|ERR_MODULE_NOT_FOUND|Failed to load url|Failed to resolve import|Cannot find package|Unknown file extension/i;

/**
 * 새 모듈을 파일 URL로 가져온다. 없는 파일·없는 가져오기만 null로 바꾸고, 문법 오류나 그 밖의 실행 오류는 그대로 던진다
 * (수집 실패를 "실패를 봤다"로 세지 않게, 계획 §6).
 */
export async function load<T>(rel: string): Promise<T | null> {
  try {
    return (await import(/* @vite-ignore */ new URL(rel, import.meta.url).href)) as T;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    if (MISSING.test(message)) return null;
    throw err;
  }
}

export function need<T>(value: T | null | undefined, what: string): T {
  expect(value, `${what}이(가) 없다(계획 §3.7). 구현 전 기준 트리에서는 이 단언이 실패해야 한다`).not.toBeNull();
  expect(value, `${what}이(가) 없다(계획 §3.7)`).not.toBeUndefined();
  return value as T;
}

/** 모듈의 공개 심볼. 파일은 있으나 심볼이 없으면 단언 실패 */
export function member<T>(mod: Record<string, unknown>, name: string, file: string): T {
  expect(mod[name], `${file}에 ${name} 공개 심볼이 없다`).not.toBeUndefined();
  return mod[name] as T;
}
