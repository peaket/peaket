'use client';
// SCR-025 웹훅 연동 실제 API 판(openapi list/create/updatePartnerWebhook·secret-rotations·deliveries·redeliveries).
// 비밀 원문은 등록·재발급 응답에만 한 번 보이고, 목록에는 발급 시각만 있다.
// 이 파일은 주소 목록을 읽어 하나를 고르고 자리를 잡는다. 입력·전송은 model/use-*와 그것을 쓰는 부품이 갖는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { asyncReadOf, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { InfoTip } from '@/shared/ui/info-tip';
import { endpointView } from '../../model/live';
import type { WebhookNotice } from '../../model/notice';
import { webhooksQuery } from '../../model/queries';
import { useEndpointChoice } from '../../model/use-endpoint-choice';
import { useEndpointEditor } from '../../model/use-endpoint-editor';
import { useSigningSecret } from '../../model/use-signing-secret';
import { useTestDelivery } from '../../model/use-test-delivery';
import { UseCases } from '../UseCases';
import { DeliverySection } from './DeliverySection';
import { EndpointAddress } from './EndpointAddress';
import { adminButton, MEMBER_WHY } from './member-gate';
import { ReceiverGuide } from './ReceiverGuide';
import { RotateSecretDialog } from './RotateSecretDialog';
import { SigningSecretSection } from './SigningSecretSection';
import { SubscriptionCard } from './SubscriptionCard';

export function LiveWebhooksPage() {
  const { isMember } = useAdminGate();
  const endpoints = asyncReadOf(useQuery(webhooksQuery));
  const list = endpoints.status === 'ready' ? endpoints.data : [];
  const { endpoint, isCreating, choose, startCreating, cancelCreating, chooseCreated } = useEndpointChoice(list);
  const [notice, setNotice] = useState<WebhookNotice | null>(null);
  const signing = useSigningSecret({ endpoint, setNotice });
  const editor = useEndpointEditor({ endpoint, setNotice, showNewSecret: signing.showNewSecret, onCreated: chooseCreated, onCreateLost: startCreating });
  const test = useTestDelivery({ endpointId: endpoint?.endpointId ?? null, setNotice });
  const view = endpoint ? endpointView(endpoint) : null;

  return (
    <>
      <div className="page-head">
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <h1>웹훅 연동</h1>
          <InfoTip label="웹훅 연동" description="판매 이벤트를 파트너사 서버로 보냅니다. 시각은 모두 KST입니다." />
        </div>
      </div>
      <div className="banner banner-info" role="note">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">
          웹훅은 판매·취소·매진·정산 같은 일이 생기면 피켓이 파트너 회사의 서버 주소로 바로 알려 주는 기능입니다. 회계 시스템이나 사내 메신저가 콘솔을
          계속 확인하지 않아도 됩니다. 이름·연락처·좌석 번호는 보내지 않습니다. 쓰지 않아도 판매와 정산에는 영향이 없습니다.
        </div>
      </div>
      <UseCases />
      {isMember ? (
        <div className="banner banner-warning" role="note" id={MEMBER_WHY}>
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">웹훅 등록·서명 비밀 재발급·다시 보내기는 파트너 관리자만 할 수 있습니다. 등록된 설정과 발송 기록은 볼 수 있습니다</div>
        </div>
      ) : null}
      {notice && notice.endpointId === (endpoint?.endpointId ?? null) ? (
        <div className={notice.kind === 'ok' ? 'banner banner-success' : 'banner banner-danger'} role={notice.kind === 'ok' ? 'status' : 'alert'}>
          <i className={notice.kind === 'ok' ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}

      {endpoints.status === 'loading' ? <LoadingCard label="웹훅 설정을 불러오는 중입니다" /> : null}
      {endpoints.status === 'error' ? <ErrorCard error={endpoints.error} onRetry={endpoints.reload} fallback="웹훅 설정을 불러오지 못했습니다" /> : null}
      <RefreshError read={endpoints} title="웹훅 설정을 다시 불러오지 못했습니다" />

      {endpoints.status === 'ready' ? (
        <div className="grid-12 max-lg:flex max-lg:flex-col max-lg:gap-5" style={{ rowGap: 20, alignItems: 'start' }}>
          <section className="span-7 card col" style={{ padding: 24, gap: 24 }} aria-labelledby="h-setup">
            <div className="row between wrap" style={{ gap: 8 }}>
              <h2 className="t-lg" id="h-setup">
                받는 주소와 서명
              </h2>
              {view ? <span className={view.badge}>{view.label}</span> : null}
            </div>
            {!isCreating && list.length > 1 ? (
              <div className="field">
                <label className="label" htmlFor="wh-endpoint">
                  관리할 웹훅 주소
                </label>
                <div className="input-group">
                  <select id="wh-endpoint" style={{ width: '100%', minWidth: 0 }} value={endpoint?.endpointId ?? ''} onChange={(e) => choose(e.target.value)}>
                    {list.map((e) => (
                      <option key={e.endpointId} value={e.endpointId}>
                        {e.url}
                      </option>
                    ))}
                  </select>
                  <i className="ic ic-chevron-down" aria-hidden="true" />
                </div>
              </div>
            ) : null}
            <BigScreenNotice title="웹훅 주소·이벤트·서명 비밀은 태블릿이나 데스크톱에서 바꿉니다" body="휴대폰에서는 설정과 발송 기록을 봅니다" />
            <div className="row max-md:hidden" style={{ justifyContent: 'flex-end' }}>
              {isCreating ? (
                <button className="btn btn-ghost btn-sm" type="button" disabled={editor.saving} onClick={cancelCreating}>
                  등록 취소
                </button>
              ) : (
                <button className="btn btn-outline btn-sm" type="button" {...adminButton(isMember, startCreating)}>
                  <i className="ic ic-plus" aria-hidden="true" />
                  새 웹훅 추가
                </button>
              )}
            </div>
            <EndpointAddress endpoint={endpoint} editor={editor} test={test} />
            <SigningSecretSection endpoint={endpoint} signing={signing} />
          </section>

          <div className="span-5 flex flex-col gap-5 md:max-lg:grid md:max-lg:grid-cols-2 md:max-lg:items-start md:max-lg:gap-4">
            <ReceiverGuide />
            <SubscriptionCard editor={editor} />
          </div>
        </div>
      ) : null}

      <DeliverySection endpointId={endpoint?.endpointId ?? null} isEndpointOff={endpoint?.status === 'DISABLED'} setNotice={setNotice} />
      {signing.isConfirming && endpoint ? <RotateSecretDialog signing={signing} /> : null}
    </>
  );
}
