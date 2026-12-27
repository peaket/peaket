'use client';
// 버튼은 화면 아래에 있고 결과 알림은 위에 있다. 결과가 나오면 알림으로 초점을 옮긴다. 브라우저가 초점을 받은 알림을 보이는 자리로 스크롤한다.
import { useEffect, useRef } from 'react';

/** 알림을 그리는 요소에 달 ref. shownIn은 알림을 그리거나 그리지 않는 화면의 갈래다: 현황을 다시 불러오는 동안에는 알림이 없어 다 불러온 뒤에 옮긴다 */
export function useNoticeFocus(notice: object | null, shownIn: string) {
  const ref = useRef<HTMLDivElement>(null);
  /** 이미 초점을 옮긴 알림. 새로 고칠 때마다 다시 옮기지 않는다 */
  const announced = useRef<object | null>(null);

  // 확인 창은 닫히며 초점을 버튼으로 돌려놓지만, 그 정리는 이 효과보다 먼저 돈다
  useEffect(() => {
    const el = ref.current;
    if (!notice || !el || announced.current === notice) return;
    announced.current = notice;
    el.focus();
  }, [notice, shownIn]);

  return ref;
}
