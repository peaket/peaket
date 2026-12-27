'use client';
// SCR-025 서명 비밀의 재발급과 한 번 보이기(openapi createPartnerWebhookSecretRotation).
// 비밀 원문은 등록·재발급 응답에만 온다. 이 화면의 상태에만 두고, 캐시·저장소·로그에 넣지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { rotateWebhookSecret, type WebhookEndpoint } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import type { SetWebhookNotice } from './notice';
import { webhooksChanged } from './queries';

export interface NewSecret {
  secret: string;
  /** 이전 비밀이 함께 유효한 때. 재발급에만 있다 */
  previousValidUntil?: string;
}

export function useSigningSecret({ endpoint, setNotice }: { endpoint: WebhookEndpoint | null; setNotice: SetWebhookNotice }) {
  const { noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  const [newSecret, setNewSecret] = useState<NewSecret | null>(null);
  /** 재발급할지 묻는 창이 열려 있는가 */
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRotating, setIsRotating] = useState(false);

  async function rotate() {
    if (!endpoint) return;
    setIsRotating(true);
    setNotice(null);
    try {
      const r = await rotateWebhookSecret(endpoint.endpointId);
      setNewSecret({ secret: r.secret, previousValidUntil: r.previousSecretValidUntil });
      setIsConfirming(false);
      webhooksChanged(queryClient);
    } catch (e) {
      if (noteRefusal(e)) setIsConfirming(false);
      setNotice({ kind: 'error', text: problemMessage(e, '서명 비밀을 재발급하지 못했습니다.') });
    } finally {
      setIsRotating(false);
    }
  }

  return {
    newSecret,
    setNewSecret,
    forgetNewSecret: () => setNewSecret(null),
    isConfirming,
    askRotation: () => setIsConfirming(true),
    cancelRotation: () => setIsConfirming(false),
    isRotating,
    rotate,
  };
}

export type SigningSecret = ReturnType<typeof useSigningSecret>;
