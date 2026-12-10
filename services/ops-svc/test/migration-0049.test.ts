// F-04-13 역할 예외 마이그레이션 0049의 정적 검사(동결 로컬, LCH-270·LCH-280, FX-T12).
// 정본: docs/data.md approval_summary_view·booking_restriction, docs/features/forensic-replay.md §6.7.5.
// 0037은 이미 적용된 마이그레이션이라 고치지 않고, 권한 되돌리기만 새 번호로 분리한다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const sqlOf = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

describe('F-04-13 역할 예외 마이그레이션 0049', () => {
  test('FX-T12 77 마이그레이션 0049는 0015 기본 권한의 DELETE·승인 요약 UPDATE를 되돌린다', () => {
    const text = sqlOf('0049_fraud_action_role_exception.sql');
    expect(text).toMatch(/REVOKE UPDATE, DELETE ON approval_summary_view FROM ops_app/i);
    expect(text).toMatch(/REVOKE DELETE ON booking_restriction FROM ops_app/i);
    expect(text).toMatch(/0015의 ALTER DEFAULT PRIVILEGES/);
  });

  test('FX-T12 80 이미 적용된 0037은 고치지 않고 부여만 남긴다', () => {
    const applied = sqlOf('0037_fraud_action.sql');
    expect(applied).toMatch(/GRANT SELECT, INSERT, UPDATE ON approval_summary_view TO ops_app/i);
    expect(applied).toMatch(/GRANT SELECT, INSERT, UPDATE ON booking_restriction TO ops_app/i);
    expect(applied).not.toMatch(/REVOKE (UPDATE|DELETE) ON (approval_summary_view|booking_restriction)/i);
  });
});
