'use client';
// SCR-025 시험 웹훅 보내기(openapi createPartnerWebhookTestDelivery). 실제 판매가 없어도 받는 서버를 확인할 수 있다.
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { sendTestWebhook } from '@/shared/api/partner-live';
import { problemMessage, problemName } from '@/shared/api/problem';
import { useSending } from '@/shared/lib/use-sending';
import type { SetWebhookNotice } from './notice';
import { deliveriesChanged } from './queries';

const FAILURE_TEXT: Readonly<Record<string, string>> = {
  'webhook-test-too-soon': '시험 웹훅은 1분에 한 번 보낼 수 있습니다. 잠시 뒤 다시 눌러 주세요.',
  'webhook-endpoint-disabled': '꺼진 웹훅으로는 보낼 수 없습니다. 다시 켠 뒤에 보내세요.',
};

export function useTestDelivery({ endpointId, setNotice }: { endpointId: string | null; setNotice: SetWebhookNotice }) {
  const { noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  const { isSending, send } = useSending();

  async function sendTest() {
    if (endpointId === null) return;
    setNotice(null);
    try {
      await sendTestWebhook(endpointId);
      setNotice({ endpointId, kind: 'ok', text: "시험 웹훅을 보냈습니다. 받는 서버가 어떻게 답했는지 잠시 뒤 아래 발송 기록에 보입니다." });
      deliveriesChanged(queryClient, endpointId);
    } catch (e) {
      noteRefusal(e);
      setNotice({ endpointId, kind: 'error', text: FAILURE_TEXT[problemName(e) ?? ''] ?? problemMessage(e, '시험 웹훅을 보내지 못했습니다.') });
    }
  }

  return { isSending, sendTest: () => void send(sendTest) };
}
