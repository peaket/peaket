// 홀드 타이머 글(d5 §5.10 ④). 화면 첫 묶음에서 쓰므로 예매 흐름 기계와 나눈다.
/**
 * 남은 시간 글(홀드 타이머). 초 단위로 올림하고 음수는 0:00이다.
 * 남은 시간이 1분 이하(초 단위 올림 값 60 이하)면 tone이 warning이라 화면이 색을 바꾼다.
 */
function clockParts(remainingMs: number): { m: number; s: number } {
  const sec = Math.max(0, Math.ceil(remainingMs / 1000));
  return { m: Math.floor(sec / 60), s: sec % 60 };
}

export function holdClock(remainingMs: number): { text: string; ariaLabel: string; tone: 'normal' | 'warning' } {
  const { m, s } = clockParts(remainingMs);
  const sec = m * 60 + s;
  return { text: `좌석 ${m}:${String(s).padStart(2, '0')}`, ariaLabel: `좌석 남은 시간 ${m}분 ${s}초`, tone: sec <= 60 ? 'warning' : 'normal' };
}

/**
 * 예매 세션 남은 시간 글(첫 사용부터 25분, 연장·결제 진입 3분 포함). 홀드 타이머와 별개로 상시 보인다.
 * 서버가 준 보정 시각으로 세고, 최종 판단은 서버가 정한다.
 */
export function purchaseClock(remainingMs: number): { text: string; ariaLabel: string; tone: 'normal' | 'warning' } {
  const { m, s } = clockParts(remainingMs);
  const sec = m * 60 + s;
  return { text: `세션 ${m}:${String(s).padStart(2, '0')}`, ariaLabel: `남은 예매 세션 시간 ${m}분 ${s}초`, tone: sec <= 60 ? 'warning' : 'normal' };
}
