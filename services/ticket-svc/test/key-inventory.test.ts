// 이 서비스가 읽는 비밀·키 환경 값이 모두 비밀과 암호 키 목록(docs/security/secrets-and-keys.md '상세 목록')에 있는지 본다.
// 그 문서 '관리 규칙' 8: 키·비밀을 더하는 변경은 같은 변경에서 목록을 고친다. 새 환경 값을 더하면 아래 표와 목록에 함께 적는다.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** 환경 값 이름 → 목록에서 그 값을 가리키는 행의 이름 */
const ROW_OF: Record<string, string> = {
  PEAKET_INTERNAL_TOKEN: '서비스 사이 내부 호출 토큰',
  PEAKET_PAPER_TICKET_SIGNING_KEY: '종이 표 QR 서명 키',
  PEAKET_PAPER_TICKET_VERIFY_KEYS: '종이 표 QR 서명 키',
  PEAKET_SCANNER_MTLS_SECRET: '스캐너 mTLS 확인 머리 비밀(mTLS 선택지)',
  PEAKET_TRANSFER_REF_SECRET: '양도 받는 사람 참조 서명 키',
};
/** 이름만 비슷하고 비밀이 아닌 값 */
const NOT_SECRET = new Set(['PEAKET_TOKEN_ISSUER']);

const SRC = new URL('../src/', import.meta.url);
const source = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8'))
  .join('\n');
const names = [...new Set(source.match(/PEAKET_[A-Z0-9_]*(?:KEY|SECRET|TOKEN)[A-Z0-9_]*/g) ?? [])].filter((n) => !NOT_SECRET.has(n)).sort();
const table = readFileSync(new URL('../../../docs/security/secrets-and-keys.md', import.meta.url), 'utf8').split('## 비밀과 암호 키 상세 목록')[1]!.split('\n## ')[0]!;

describe('비밀과 암호 키 목록 대조', () => {
  test('[ASVS v5.0.0-11.1.2] ticket-svc가 읽는 비밀·키는 모두 목록의 행이 있고, 표에 남은 옛 이름이 없다', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => ROW_OF[n] === undefined)).toEqual([]);
    expect(Object.keys(ROW_OF).filter((n) => !names.includes(n))).toEqual([]);
    for (const row of new Set(Object.values(ROW_OF))) expect(table, row).toContain(`| ${row}`);
  });
});
