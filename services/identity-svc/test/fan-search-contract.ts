// 이름·전화·이메일로 팬 찾기(SCR-066, ADR-0657)의 저장소 짝 시험. 같은 씨앗·같은 기대 값을 메모리 저장소(test/fan-read.test.ts)와
// PostgreSQL 저장소(test-int/fan-search.int.test.ts)에 돌려 둘이 같은 답을 내는지 본다. 값은 모두 가짜 계정이다.
import { describe, expect, test } from 'vitest';
import type { FanAccounts, MemoryFanAccount } from '../src/modules/fan-read/index.js';

const id = (n: number): string => `0194f065-0000-7000-8000-${String(n).padStart(12, '0')}`;

export const FAN_SEEDS: readonly MemoryFanAccount[] = [
  { accountId: id(3), status: 'ACTIVE', memberCode: 'PK3-0003', nickname: '셋째', name: '김테스트', phone: '01000003333', email: 'third@example.test' },
  // 저장된 이름의 앞뒤 빈칸과 풀어쓴 한글(NFD), 하이픈이 든 번호, 대문자가 든 이메일
  { accountId: id(1), status: 'ACTIVE', memberCode: 'PK1-0001', nickname: '첫째', name: ` ${'김테스트'.normalize('NFD')} `, phone: '010-0000-1111', email: 'First@Example.test' },
  { accountId: id(2), status: 'WITHDRAWAL_PENDING', memberCode: 'PK2-0002', nickname: '둘째', name: '김테스트', phone: '01000001111', email: null },
  { accountId: id(4), status: 'ACTIVE', memberCode: 'PK4-0004', nickname: '넷째', name: '김테스트아', phone: '01000001112', email: 'xfirst@example.test' },
  // 현장 스태프 전용 계정은 팬이 아니다
  { accountId: id(5), kind: 'staff', status: 'ACTIVE', memberCode: 'PK5-0005', nickname: '스태프', name: '김테스트', phone: '01000001111', email: 'first@example.test' },
  // 탈퇴를 마쳐 값을 지운 계정
  { accountId: id(6), status: 'DELETED', memberCode: 'PK6-0006', nickname: '', name: null, phone: null, email: null },
];

export function describeFanSearchContract(kind: string, accounts: () => FanAccounts): void {
  const idsOf = async (...args: Parameters<FanAccounts['search']>) => (await accounts().search(...args)).map((a) => a.accountId);

  describe(`SCR-066 이름·전화·이메일로 팬 찾기(${kind})`, () => {
    test('SCR-066 ② 전체가 같은 값만 계정 ID 차례로 찾고 일부만 맞는 값·스태프 계정은 찾지 않는다', async () => {
      expect(await idsOf({ by: 'name', value: '김테스트' }, 21)).toEqual([id(1), id(2), id(3)]);
      expect(await idsOf({ by: 'name', value: '김테스' }, 21)).toEqual([]);
      expect(await idsOf({ by: 'phone', value: '01000001111' }, 21)).toEqual([id(1), id(2)]);
      expect(await idsOf({ by: 'phone', value: '0100000111' }, 21)).toEqual([]);
      expect(await idsOf({ by: 'email', value: 'first@example.test' }, 21)).toEqual([id(1)]);
      expect(await idsOf({ by: 'email', value: 'example.test' }, 21)).toEqual([]);
    });

    test('SCR-066 ② limit개까지만 주고, 줄에는 가린 값만 있다', async () => {
      expect(await idsOf({ by: 'name', value: '김테스트' }, 2)).toEqual([id(1), id(2)]);
      expect(await accounts().search({ by: 'phone', value: '01000003333' }, 21)).toEqual([
        { accountId: id(3), memberCode: 'PK3-0003', nickname: '셋째', status: 'ACTIVE', nameMasked: '김**트', phoneMasked: '****3333', emailMasked: 't***@example.test' },
      ]);
    });
  });
}
