// F-04-21-trust 시험 공용 도구. 없는 모듈은 파일 존재를 먼저 확인한 뒤 동적 import를 받아
// 파일 부재를 '수집 실패'가 아니라 단언 실패로 만든다(계획 §6.1, docs/architecture.md §8.6).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

export type Mod = Record<string, any>;

/** 부르는 쪽은 `.js`로 적지만 원천은 `.ts`다. `.ts`를 먼저 보고, 없을 때만 `.js`(빌드·다리)를 본다. */
const candidatesOf = (rel: string): string[] => (rel.endsWith('.js') ? [`${rel.slice(0, -3)}.ts`, rel] : [rel]);

/** 파일이 없으면 null. 있으면 실제 import(문법·의존 오류는 그대로 드러난다). */
export async function load(rel: string): Promise<Mod | null> {
  for (const candidate of candidatesOf(rel)) {
    const url = new URL(candidate, import.meta.url);
    if (!existsSync(fileURLToPath(url))) continue;
    return (await import(/* @vite-ignore */ url.href)) as Mod;
  }
  return null;
}

export async function need(rel: string): Promise<Mod> {
  const mod = await load(rel);
  const tried = candidatesOf(rel).join(' 또는 ');
  expect(mod, `${tried} 파일이 아직 없다`).not.toBeNull();
  return mod!;
}

export function needValue<T = any>(m: Mod, name: string): T {
  const v = m[name];
  expect(v, `${name}를 내보내야 한다`).toBeDefined();
  return v as T;
}

export function needFn<T extends (...args: any[]) => any = (...args: any[]) => any>(m: Mod, name: string): T {
  const v = m[name];
  expect(v, `${name}를 내보내야 한다`).toBeTypeOf('function');
  return v as T;
}
