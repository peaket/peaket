'use client';
// SCR-025 주소와 구독의 입력, 그리고 그 저장(openapi createPartnerWebhook·updatePartnerWebhook). 고치기는 읽은 판을 If-Match로 싣는다.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { createWebhook, updateWebhook, type WebhookEndpoint, type WebhookEventType } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { checkWebhookUrl } from './live';
import type { SetWebhookNotice } from './notice';
import { webhookCreated, webhooksChanged } from './queries';
import type { NewSecret } from './use-signing-secret';

export interface EndpointEditorOptions {
  /** 고치는 주소. null이면 저장이 등록이다 */
  endpoint: WebhookEndpoint | null;
  setNotice: SetWebhookNotice;
  /** 등록 응답에만 오는 비밀 원문을 보인다 */
  setNewSecret: (secret: NewSecret) => void;
  onCreated: (endpointId: string) => void;
}

export function useEndpointEditor({ endpoint, setNotice, setNewSecret, onCreated }: EndpointEditorOptions) {
  const { noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [eventTypes, setEventTypes] = useState<WebhookEventType[]>([]);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 다른 주소를 고를 때뿐 아니라 같은 주소의 새 판을 받을 때도 서버 값으로 맞춘다. key로 새로 열면 저장할 때마다 누른 버튼의 초점을 잃는다
  useEffect(() => {
    if (!endpoint) {
      setUrl('');
      setEventTypes([]);
      return;
    }
    setUrl(endpoint.url);
    setEventTypes(endpoint.eventTypes);
  }, [endpoint]);

  async function save() {
    const check = checkWebhookUrl(url);
    if (!check.ok) {
      setUrlError(check.message ?? '주소를 확인해 주세요');
      return;
    }
    setUrlError(null);
    setSaving(true);
    setNotice(null);
    try {
      if (endpoint) {
        await updateWebhook(endpoint.endpointId, { url: url.trim(), eventTypes }, endpoint.version);
        setNotice({ kind: 'ok', text: '웹훅 주소와 구독을 저장했습니다.' });
      } else {
        const { secret, ...created } = await createWebhook({ url: url.trim(), eventTypes });
        webhookCreated(queryClient, created);
        setNewSecret({ secret });
        onCreated(created.endpointId);
        setNotice({ kind: 'ok', text: '웹훅을 등록했습니다. 서명 비밀은 지금 한 번만 보입니다.' });
      }
      webhooksChanged(queryClient);
    } catch (e) {
      noteRefusal(e);
      setNotice({ kind: 'error', text: problemMessage(e, '웹훅을 저장하지 못했습니다.') });
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus() {
    if (!endpoint) return;
    setSaving(true);
    setNotice(null);
    try {
      await updateWebhook(endpoint.endpointId, { status: endpoint.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }, endpoint.version);
      setNotice({ kind: 'ok', text: endpoint.status === 'ACTIVE' ? '웹훅을 껐습니다.' : '웹훅을 다시 켰습니다.' });
      webhooksChanged(queryClient);
    } catch (e) {
      noteRefusal(e);
      setNotice({ kind: 'error', text: problemMessage(e, '웹훅 상태를 바꾸지 못했습니다.') });
    } finally {
      setSaving(false);
    }
  }

  return { url, setUrl, urlError, eventTypes, setEventTypes, saving, save, toggleStatus };
}

export type EndpointEditor = ReturnType<typeof useEndpointEditor>;
