// 이 서비스가 읽는 비밀·키 환경 값이 모두 비밀과 암호 키 목록(docs/security/secrets-and-keys.md '상세 목록')에 있는지 본다.
// 그 문서 '관리 규칙' 8: 키·비밀을 더하는 변경은 같은 변경에서 목록을 고친다. 새 환경 값을 더하면 아래 표와 목록에 함께 적는다.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** 환경 값 이름 → 목록에서 그 값을 가리키는 행의 이름 */
const ROW_OF: Record<string, string> = {
  PEAKET_ADMIN_PEPPER_KEY: '관리자 비밀번호 페퍼 키',
  PEAKET_ADMIN_PEPPER_KMS_KEYS: '관리자 비밀번호 페퍼 키',
  PEAKET_ADMIN_TOKEN_KEY: '관리 토큰 서명 키',
  PEAKET_ADMIN_TOTP_KEY: 'TOTP 시드 암호화 키',
  PEAKET_ADMIN_TOTP_KMS_KEY: 'TOTP 시드 암호화 키',
  PEAKET_CI_HMAC_KEY: '연계정보(CI) HMAC 키',
  PEAKET_CI_HMAC_KEYS: '연계정보(CI) HMAC 키',
  PEAKET_CI_HMAC_KMS_KEYS: '연계정보(CI) HMAC 키',
  PEAKET_FAN_TOKEN_KEY: '팬 액세스 토큰 서명 키',
  PEAKET_INTERNAL_GRPC_TOKEN: '서비스 사이 내부 호출 토큰',
  PEAKET_INTERNAL_TOKEN: '서비스 사이 내부 호출 토큰',
  PEAKET_PID_HMAC_KEY: '사람 식별값(pid) HMAC 키',
  PEAKET_PID_HMAC_KEY_VERSION: '사람 식별값(pid) HMAC 키',
  PEAKET_PID_HMAC_KMS_KEY: '사람 식별값(pid) HMAC 키',
  PEAKET_STAFF_TOKEN_KEY: '현장 스태프 토큰 서명 키',
  PEAKET_TEST_VERIFICATION_SECRET: '휴대폰 본인확인 대행사 API 자격 증명',
  PEAKET_TURNSTILE_SECRET: '사람 확인(Turnstile) 시크릿 키',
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
  test('[ASVS v5.0.0-11.1.2] identity-svc가 읽는 비밀·키는 모두 목록의 행이 있고, 표에 남은 옛 이름이 없다', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => ROW_OF[n] === undefined)).toEqual([]);
    expect(Object.keys(ROW_OF).filter((n) => !names.includes(n))).toEqual([]);
    for (const row of new Set(Object.values(ROW_OF))) expect(table, row).toContain(`| ${row}`);
  });
});
