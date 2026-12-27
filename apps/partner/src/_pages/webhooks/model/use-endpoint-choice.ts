'use client';
// SCR-025 관리할 웹훅 주소 고르기. 새 주소를 등록하는 동안에는 고른 주소가 없다.
import { useState } from 'react';
import type { WebhookEndpoint } from '@/shared/api/partner-live';

/** 고른 주소가 목록에 없으면 첫 주소다 */
export function useEndpointChoice(list: readonly WebhookEndpoint[]) {
  const [endpointId, setEndpointId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const endpoint = isCreating ? null : (list.find((e) => e.endpointId === endpointId) ?? list[0] ?? null);

  return {
    /** 고른 주소. 등록하는 중이거나 주소가 하나도 없으면 null이고, 그때 저장은 등록이다 */
    endpoint,
    isCreating,
    choose: setEndpointId,
    startCreating: () => {
      setIsCreating(true);
      setEndpointId(null);
    },
    cancelCreating: () => {
      setIsCreating(false);
      setEndpointId(list[0]?.endpointId ?? null);
    },
    /** 등록했다. 방금 만든 주소를 고른다 */
    chooseCreated: (createdId: string) => {
      setEndpointId(createdId);
      setIsCreating(false);
    },
  };
}
