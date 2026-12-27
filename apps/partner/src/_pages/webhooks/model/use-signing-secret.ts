'use client';
// SCR-025 서명 비밀의 재발급과 한 번 보이기(openapi createPartnerWebhookSecretRotation).
// 비밀 원문은 등록·재발급 응답에만 온다. 이 화면의 상태에만 두고, 캐시·저장소·로그에 넣지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { rotateWebhookSecret, type WebhookEndpoint } from '@/shared/api/partner-live';
import { isAnswerLost, problemMessage, problemName } from '@/shared/api/problem';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import type { SetWebhookNotice } from './notice';
import { webhooksChanged } from './queries';

export interface NewSecret {
  secret: string;
  /** 이전 비밀이 함께 유효한 때. 재발급에만 있다 */
  previousValidUntil?: string;
}

/** 서버는 같은 주소의 비밀을 1분 안에 다시 바꾸지 않는다(core-svc modules/notify application/webhooks.ts) */
const ROTATED_JUST_NOW = '비밀을 방금 바꿨습니다. 1분 뒤에 다시 시도해 주세요.';

export function useSigningSecret({ endpoint, setNotice }: { endpoint: WebhookEndpoint | null; setNotice: SetWebhookNotice }) {
  const { noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  /**
   * 아직 확인하지 않은 새 비밀(주소마다). 제 주소를 고른 동안에만 보이고, 다른 주소를 보다 돌아오면 다시 보인다.
   * 주소를 바꿀 때 지우거나 막지 않는다: 지우면 다시 볼 길이 없고, 묻는 창을 하나 더 두지 않아도 된다
   */
  const [newSecrets, setNewSecrets] = useState<Readonly<Record<string, NewSecret>>>({});
  /** 재발급할지 묻는 창이 열려 있는가 */
  const [isConfirming, setIsConfirming] = useState(false);
  const { isSending: isRotating, send } = useSending();
  /** 묻는 창 안에 보일 실패의 글 */
  const [rotationError, setRotationError] = useState<string | null>(null);
  const attempts = useAttemptKeys();
  /** 재발급의 답을 잃은 주소들. 처음 만든 비밀을 받을 때까지 창에 알린다 */
  const [lostIds, setLostIds] = useState<readonly string[]>([]);

  const showNewSecret = (endpointId: string, secret: NewSecret) => setNewSecrets((prev) => ({ ...prev, [endpointId]: secret }));

  async function rotate() {
    if (!endpoint) return;
    const { endpointId } = endpoint;
    setNotice(null);
    setRotationError(null);
    try {
      const r = await attempts.send(endpointId, '', (key) => rotateWebhookSecret(endpointId, key));
      showNewSecret(endpointId, { secret: r.secret, previousValidUntil: r.previousSecretValidUntil });
      setLostIds((prev) => prev.filter((id) => id !== endpointId));
      setIsConfirming(false);
      webhooksChanged(queryClient);
    } catch (e) {
      const text = problemName(e) === 'rotation-too-soon' ? ROTATED_JUST_NOW : problemMessage(e, '서명 비밀을 재발급하지 못했습니다.');
      if (noteRefusal(e)) {
        setIsConfirming(false);
        setNotice({ endpointId, kind: 'error', text });
      } else if (isAnswerLost(e)) {
        setLostIds((prev) => [...prev.filter((id) => id !== endpointId), endpointId]);
        webhooksChanged(queryClient);
      } else {
        setRotationError(text);
      }
    }
  }

  return {
    /** 고른 주소의 새 비밀 */
    newSecret: endpoint ? (newSecrets[endpoint.endpointId] ?? null) : null,
    showNewSecret,
    /** 사람이 확인했다 */
    forgetNewSecret: (endpointId: string) => setNewSecrets(({ [endpointId]: _seen, ...rest }) => rest),
    isConfirming,
    askRotation: () => {
      setRotationError(null);
      setIsConfirming(true);
    },
    cancelRotation: () => setIsConfirming(false),
    isRotating,
    rotationError,
    isRotationLost: endpoint !== null && lostIds.includes(endpoint.endpointId),
    rotate: () => void send(rotate),
  };
}

export type SigningSecret = ReturnType<typeof useSigningSecret>;
