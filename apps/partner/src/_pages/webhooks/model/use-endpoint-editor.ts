'use client';
// SCR-025 주소와 구독의 입력, 그리고 그 저장(openapi createPartnerWebhook·updatePartnerWebhook). 고치기는 읽은 판을 If-Match로 싣는다.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { createWebhook, updateWebhook, type WebhookEndpoint, type WebhookEventType } from '@/shared/api/partner-live';
import { isAnswerLost, isResultSuperseded, problemMessage, problemName } from '@/shared/api/problem';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { checkWebhookUrl } from './live';
import type { SetWebhookNotice } from './notice';
import { webhookCreated, webhooksChanged } from './queries';
import type { NewSecret } from './use-signing-secret';

const CREATE_LOST =
  '답을 받지 못했습니다. 이미 등록됐을 수 있습니다. 적은 값 그대로 [웹훅 등록]을 다시 눌러 주세요. 이미 등록됐으면 하나 더 만들지 않고 서명 비밀을 보여 드립니다.';
/** 앞서 보낸 등록은 됐는데 그 뒤 비밀이 바뀌었다 */
const CREATED_THEN_ROTATED = '이 웹훅은 이미 등록됐고 서명 비밀이 그 뒤에 바뀌었습니다. [등록 취소]를 누르고 목록에서 확인해 주세요.';

/** 서버가 이름을 풀어 본 뒤에야 아는 거절이 있다(없는 도메인, 사설 IP로 풀리는 이름) */
const URL_REFUSED =
  '이 주소는 등록할 수 없습니다. 인터넷에서 찾을 수 있는 https 주소인지 확인해 주세요. 443 포트만 받고, IP 주소·localhost·사용자 정보(user:pass@)가 든 주소나 회사 안에서만 열리는 주소는 받지 않습니다';

const NO_EVENTS: WebhookEventType[] = [];

export interface EndpointEditorOptions {
  /** 고치는 주소. null이면 저장이 등록이다 */
  endpoint: WebhookEndpoint | null;
  setNotice: SetWebhookNotice;
  /** 등록 응답에만 오는 비밀 원문을 보인다 */
  showNewSecret: (endpointId: string, secret: NewSecret) => void;
  onCreated: (endpointId: string) => void;
  /** 등록됐는지 모른다. 다시 읽은 목록이 적은 주소와 알림을 밀어내지 않게 등록하던 자리에 머문다 */
  onCreateLost: () => void;
}

export function useEndpointEditor({ endpoint, setNotice, showNewSecret, onCreated, onCreateLost }: EndpointEditorOptions) {
  const { noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [eventTypes, setEventTypes] = useState<WebhookEventType[]>([]);
  const [urlError, setUrlError] = useState<string | null>(null);
  const { isSending: saving, send } = useSending();
  const attempts = useAttemptKeys();
  const endpointId = endpoint?.endpointId ?? null;
  const savedUrl = endpoint?.url ?? '';
  const savedEventTypes = endpoint?.eventTypes ?? NO_EVENTS;

  // 다른 주소를 고르거나 저장된 주소·구독이 바뀌면 서버 값으로 맞춘다. 켜고 끄기나 비밀 재발급으로 판만 바뀌면 적던 것을 둔다.
  // key로 새로 열면 고르기 칸과 저장 버튼의 초점을 잃는다
  useEffect(() => {
    setUrl(savedUrl);
    setEventTypes(savedEventTypes);
    setUrlError(null);
  }, [endpointId, savedUrl, savedEventTypes]);

  async function save() {
    const check = checkWebhookUrl(url);
    if (!check.ok) {
      setUrlError(check.message ?? '주소를 확인해 주세요');
      return;
    }
    setUrlError(null);
    setNotice(null);
    try {
      if (endpoint) {
        await updateWebhook(endpoint.endpointId, { url: url.trim(), eventTypes }, endpoint.version);
        setNotice({ endpointId, kind: 'ok', text: '웹훅 주소와 구독을 저장했습니다.' });
      } else {
        const body = { url: url.trim(), eventTypes };
        const { secret, ...created } = await attempts.send('create', JSON.stringify(body), (key) => createWebhook(body, key));
        webhookCreated(queryClient, created);
        showNewSecret(created.endpointId, { secret });
        onCreated(created.endpointId);
        setNotice({ endpointId: created.endpointId, kind: 'ok', text: '웹훅을 등록했습니다. 서명 비밀은 지금 한 번만 보입니다.' });
      }
      webhooksChanged(queryClient);
    } catch (e) {
      noteRefusal(e);
      if (!endpoint && isAnswerLost(e)) {
        onCreateLost();
        setNotice({ endpointId: null, kind: 'error', text: CREATE_LOST });
        webhooksChanged(queryClient);
        return;
      }
      if (problemName(e) === 'webhook-url-not-allowed') {
        setUrlError(URL_REFUSED);
        return;
      }
      const isAlreadyCreated = !endpoint && isResultSuperseded(e);
      if (isAlreadyCreated) webhooksChanged(queryClient);
      setNotice({ endpointId, kind: 'error', text: isAlreadyCreated ? CREATED_THEN_ROTATED : problemMessage(e, '웹훅을 저장하지 못했습니다.') });
    }
  }

  async function toggleStatus() {
    if (!endpoint) return;
    setNotice(null);
    try {
      await updateWebhook(endpoint.endpointId, { status: endpoint.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }, endpoint.version);
      setNotice({ endpointId, kind: 'ok', text: endpoint.status === 'ACTIVE' ? '웹훅을 껐습니다.' : '웹훅을 다시 켰습니다.' });
      webhooksChanged(queryClient);
    } catch (e) {
      noteRefusal(e);
      setNotice({ endpointId, kind: 'error', text: problemMessage(e, '웹훅 상태를 바꾸지 못했습니다.') });
    }
  }

  return { url, setUrl, urlError, eventTypes, setEventTypes, saving, save: () => void send(save), toggleStatus: () => void send(toggleStatus) };
}

export type EndpointEditor = ReturnType<typeof useEndpointEditor>;
