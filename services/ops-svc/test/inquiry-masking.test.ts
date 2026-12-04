// F-06-5 ⑭ 세부 6 문의 본문의 계좌번호 꼴 찾기·가리기(ops-svc, 2026-12-04 kind 확인 결함 K4, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: docs/design/d5-screen-blueprint.md §5.30 SCR-056 "담당자 화면(SCR-045)은 같은 패턴을 가려 보인다", docs/security/asvs/support.md '§7②6호' 행
// (하이픈·공백을 뺀 10~14자리 [가정], 휴대폰 번호와 PEAKET 예매번호·주문번호 형식은 뺀다, 저장값은 바꾸지 않는다).
// 규칙은 팬 웹 apps/web/src/_pages/inquiry-new/model/account.test.mjs와 같은 값으로 묶는다(두 곳이 어긋나지 않게). 바꿀 글만 '(계좌번호 가림)'이다.
// 구현 전 트리에는 domain/inquiry-masking.ts가 없어 가져오기부터 실패한다.
import { describe, expect, test } from 'vitest';
import { findAccountNumbers, maskAccountNumbers } from '../src/modules/cases/domain/inquiry-masking.js';

describe('F-06-5 ⑭ 세부 6 계좌번호 꼴', () => {
  test('F-06-5 ⑭ 세부 6 하이픈·공백을 뺀 10~14자리를 찾고 9·15자리는 찾지 않는다(팬 웹과 같은 값)', () => {
    expect(findAccountNumbers('계좌 123-456-7890 입금')).toEqual([{ index: 3, text: '123-456-7890' }]);
    expect(findAccountNumbers('1234 5678 9012')).toEqual([{ index: 0, text: '1234 5678 9012' }]);
    expect(findAccountNumbers('1234567890')).toEqual([{ index: 0, text: '1234567890' }]);
    expect(findAccountNumbers('12345678901234')).toEqual([{ index: 0, text: '12345678901234' }]);
    expect(findAccountNumbers('123-4567-8901234')).toEqual([{ index: 0, text: '123-4567-8901234' }]);
    expect(findAccountNumbers('123456789')).toEqual([]);
    expect(findAccountNumbers('123456789012345')).toEqual([]);
    expect(findAccountNumbers('12-34-56-789')).toEqual([]);
  });

  test('F-06-5 ⑭ 세부 6 휴대폰(01x)·예매번호(20으로 시작하는 13자리)·주문번호(ord- 뒤)는 빼고, 여러 개는 모두 찾는다', () => {
    for (const kept of ['010-1234-5678', '01012345678', '2026120100001', '20 2612 0100 001', 'ord-1234567890', '주문 ORD-1234567890 확인']) {
      expect(findAccountNumbers(kept), kept).toEqual([]);
    }
    expect(findAccountNumbers('201234567890')).toEqual([{ index: 0, text: '201234567890' }]);
    expect(findAccountNumbers('첫 계좌 123-456-7890, 둘째 계좌 9876543210')).toEqual([
      { index: 5, text: '123-456-7890' },
      { index: 25, text: '9876543210' },
    ]);
  });

  test('F-06-5 ⑭ 세부 6 가리기는 찾은 자리만 (계좌번호 가림)으로 바꾸고 제외 대상은 그대로 두며, 바꿀 글을 주면 팬 웹과 같은 결과다', () => {
    expect(maskAccountNumbers('입금 계좌 110-123-456789 로 보냈습니다')).toBe('입금 계좌 (계좌번호 가림) 로 보냈습니다');
    expect(maskAccountNumbers('A 1234567890 B 987-654-3210 C')).toBe('A (계좌번호 가림) B (계좌번호 가림) C');
    const kept = '010-1234-5678, ord-1234567890, 2026120100001';
    expect(maskAccountNumbers(kept)).toBe(kept);
    expect(findAccountNumbers(maskAccountNumbers('계좌 123-456-7890'))).toEqual([]);
    // 팬 웹 '지우고 보내기'와 같은 규칙인지 같은 바꿀 글로 대조한다
    expect(maskAccountNumbers('입금 계좌 110-123-456789 로 보냈습니다', '(계좌번호 지움)')).toBe('입금 계좌 (계좌번호 지움) 로 보냈습니다');
  });

  // 시험 리뷰 TR-07: 정본 규칙(하이픈·공백을 뺀 10~14자리, asvs/support.md '§7②6호')은 '날짜 빈칸 시'를 숫자 10자리로 읽는다.
  // 알려진 오탐을 팬 웹과 같은 값으로 못 박아 구현이 모르는 사이에 바뀌지 않게 한다(저장값은 그대로라 피해는 담당자 화면 표시뿐, 계획 '남는 위험')
  test('F-06-5 ⑭ 세부 6 날짜 뒤에 빈칸과 시가 이어지면 숫자 10자리라 계좌번호 꼴로 가리고(알려진 오탐, 팬 웹과 같은 값), 날짜만·ISO 시각·월/일 꼴은 그대로 둔다', () => {
    expect(findAccountNumbers('2026-11-20 14:30')).toEqual([{ index: 0, text: '2026-11-20 14' }]);
    expect(maskAccountNumbers('답변 기한 2026-11-20 14:30까지')).toBe('답변 기한 (계좌번호 가림):30까지');
    for (const kept of ['2026-11-20', '2026-11-20T14:30', '11/20 14:30', '10/27까지']) expect(maskAccountNumbers(kept), kept).toBe(kept);
  });
});
