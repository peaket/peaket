// 좌석 Redis에서 사람을 가리키는 키가 데이터 분류표에 빠짐없이 있는지(docs/security/asvs/seat-hold.md 14.1.1, 정본 docs/security/data-classification.md).
// 새 키 함수를 더하면서 계정·구매 세션·홀드 ID를 키에 넣으면 분류표에 적을 때까지 실패한다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { seatKeys, sessionKeys } from '../src/modules/inventory/index.js';

const DOC = readFileSync(new URL('../../../docs/security/data-classification.md', import.meta.url), 'utf8');
const rows = DOC.split('\n').filter((l) => l.startsWith('| '));

/** 키 이름의 고정된 마디(예 's:{event:E}:quota:{account}' → 'quota') */
const kindOf = (key: string) => key.replace(/^s:(\{event:[^}]*\}:)?/, '').split(':')[0]!;

describe('좌석 Redis 키의 분류', () => {
  test('[ASVS v5.0.0-14.1.1] 키에 계정·구매 세션·홀드 ID가 드는 좌석 키는 모두 분류표의 개인정보 등급 행에 있다', () => {
    const fns: Record<string, (...a: never[]) => string> = { ...seatKeys, ...sessionKeys };
    // 인자 이름으로 사람을 가리키는 값이 드는지 본다(원본의 화살표 함수 머리)
    const personal = Object.entries(fns).filter(([, f]) => /account|purchaseSessionId|holdId|jti/i.test(String(f).split('=>')[0]!));
    expect(personal.map(([k]) => k).sort()).toEqual(['failed', 'holds', 'idem', 'marker', 'quota', 'rel', 'session']);
    const missing = personal.filter(([, f]) => {
      const key = f(...(['E', 'x', 'y'] as never[]));
      return !rows.some((r) => new RegExp(`\`s:(\\{event:E\\}:)?${kindOf(key)}[:\`]`).test(r) && /\| P[012] \|/.test(r));
    });
    expect(missing.map(([k]) => k)).toEqual([]);
  });
});
