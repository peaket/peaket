// 새 모듈을 단언으로 실패시키는 시험 도구(F-04-21-consume). 구현 전 기준 트리에서 수집 실패가 아니라 단언 실패를 만든다.
import { expect } from 'vitest';

const MISSING = /Cannot find module|ERR_MODULE_NOT_FOUND|Failed to load url|Failed to resolve import|Cannot find package|Unknown file extension/i;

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
  expect(value, `${what}이(가) 없다(계획 §4.6·§6.2). 구현 전 기준 트리에서는 이 단언이 실패해야 한다`).not.toBeNull();
  expect(value, `${what}이(가) 없다(계획 §4.6·§6.2)`).not.toBeUndefined();
  return value as T;
}

export function member<T>(mod: Record<string, unknown>, name: string, file: string): T {
  expect(mod[name], `${file}에 ${name} 공개 심볼이 없다`).not.toBeUndefined();
  return mod[name] as T;
}
