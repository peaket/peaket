// SCR-065 쓰기의 공통 자리: 화면 위 알림 하나와 '보내는 중'. 등록·계약 변경·판매자 검토가 나눠 쓴다.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';

export interface PromoterNotice {
  tone: 'ok' | 'bad';
  text: string;
}

export function usePromoterDesk(selectedId: string | null) {
  const client = useQueryClient();
  const [notice, setNotice] = useState<PromoterNotice | null>(null);
  const [isBusy, setBusy] = useState(false);
  const sendOnce = useSendOnce();
  // 비동기 응답이 돌아왔을 때 아직 같은 파트너를 보고 있는지 센다(다른 파트너의 화면에 알리지 않는다).
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  // 파트너사 등록 성공 알림은 새 파트너를 고르며 나오므로 그 선택 전환 동안만 남긴다.
  const keptFor = useRef<string | null>(null);

  // 다른 파트너로 바꾸면 앞 파트너의 알림을 비운다(등록 성공 뒤 새 파트너로 옮기는 중이면 남긴다).
  useEffect(() => {
    if (keptFor.current === null) setNotice(null);
    else if (selectedId === keptFor.current) keptFor.current = null;
  }, [selectedId]);

  return {
    client,
    notice,
    setNotice,
    isBusy,
    setBusy,
    sendOnce,
    /** 이 파트너를 고를 때까지 지금 알림을 지우지 않는다 */
    keepNoticeUntil: (promoterId: string) => {
      keptFor.current = promoterId;
    },
    isSelected: (promoterId: string) => selectedRef.current === promoterId,
  };
}

export type PromoterDesk = ReturnType<typeof usePromoterDesk>;
