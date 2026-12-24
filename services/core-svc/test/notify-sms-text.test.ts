// VENDOR-sms-fix: 문자로 보낼 수 없는 글자를 바꾸거나 뺀 뒤 보낸다(notify §4.10.2, Solapi 상태 코드 1029).
import { describe, expect, test } from 'vitest';
import { bookingSmsBodyOf, bookingTemplateVariables, smsBodyOf, smsByteLength, smsChannelOf } from '../src/modules/notify/index.js';
import { smsText } from '../src/modules/notify/domain/sms-text.js';

describe('N-T26 문자로 보낼 수 있는 글자', () => {
  test.each([
    ['보낼 수 있는 글은 그대로다', '[피켓] 겨울 콘서트 〈별〉 ♥ ★ ① 2026-12-24\n확인하세요', '[피켓] 겨울 콘서트 〈별〉 ♥ ★ ① 2026-12-24\n확인하세요'],
    ['악센트를 뗀다', 'Beyoncé Café', 'Beyonce Cafe'],
    ['이모지는 빈칸까지 정리해 뺀다', '🎉 겨울 👨‍👩‍👧 콘서트 🔥', '겨울 콘서트'],
    ['이모지 하트·숫자 단추는 같은 뜻의 글자로 바꾼다', '봄❤️밤 1️⃣부', '봄♥밤 1부'],
    ['줄표·가운뎃점·통화 기호를 바꾼다', 'A – B • C ₩100 €5', 'A - B · C ￦100 EUR5'],
    ['맥에서 풀어 쓴 한글을 합친다', '한글'.normalize('NFD'), '한글'],
    ['완성형에 없는 한글은 자모로 푼다', '뷁 펲', 'ㅂㅞㄺ ㅍㅔㅍ'],
    ['바꿀 수 없는 글자는 자리를 남긴다', '东京 ไ', '□京 □'],
    ['보이지 않는 글자를 뺀다', '겨울\u200b\u0007 콘서트\u00a0A', '겨울 콘서트 A'],
  ])('%s', (_name, raw, want) => {
    expect(smsText(raw)).toBe(want);
  });

  test('예매 확정 문자는 바꾼 뒤의 글로 SMS·LMS를 가르고, 이름이 모두 이모지면 공연이라고 적는다', () => {
    const vars = { productionName: '🎉🎉🎉🎉🎉 Café', eventStartsAt: '2026-12-24T19:30:00+09:00' };
    const body = bookingSmsBodyOf(vars);
    expect(body).toBe('피켓: Cafe 예매가 확정되었습니다. 자세한 내용은 마이 티켓에서 확인하세요.');
    expect(smsByteLength(body)).toBeLessThanOrEqual(90);
    expect(smsChannelOf(body)).toBe('SMS');
    // 자모로 풀면 길어진다. 늘어난 글이 90바이트를 넘으면 LMS다
    expect(smsChannelOf(bookingSmsBodyOf({ productionName: '펲펲펲펲펲' }))).toBe('LMS');
    expect(bookingSmsBodyOf({ productionName: '🎉' })).toContain('피켓: 공연 예매가');
    // 알림톡 변수는 원문이다
    expect(bookingTemplateVariables(vars)['공연명']).toBe('🎉🎉🎉🎉🎉 Café');
  });

  test('다른 알림 문자도 같은 규칙을 지난다', () => {
    expect(smsBodyOf({ title: '취소 안내', body: 'Café 🎉 회차' })).toBe('[피켓] 취소 안내\nCafe 회차');
  });
});
