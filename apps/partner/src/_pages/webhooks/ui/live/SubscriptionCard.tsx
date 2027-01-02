'use client';
// SCR-025 구독할 이벤트 고르기. 저장은 주소와 함께 간다.
import { useAdminGate } from '@/features/admin-only';
import type { WebhookEventType } from '@/shared/api/partner-live';
import { EVENT_TYPE_OPTIONS, subscriptionText, toggleEvent } from '../../model/live';
import type { EndpointEditor } from '../../model/use-endpoint-editor';
import { adminButton } from './member-gate';

export function SubscriptionCard({ editor }: { editor: EndpointEditor }) {
  const { isMember } = useAdminGate();
  const { eventTypes, setEventTypes, saving, save } = editor;
  return (
    <section className="card col p-5 lg:px-6" style={{ gap: 12 }} aria-labelledby="h-sub">
      <h2 className="t-md fw-b" id="h-sub">
        구독할 이벤트
      </h2>
      {eventTypes.length === 0 ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">고른 이벤트가 없어 보내지 않습니다</div>
        </div>
      ) : null}
      <EventPicker selected={eventTypes} onChange={setEventTypes} disabled={isMember || saving} />
      <p className="t-xs muted">{subscriptionText(eventTypes)}</p>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-outline btn-sm max-md:hidden" type="button" {...adminButton(isMember, save, saving)}>
          구독 저장
        </button>
      </div>
    </section>
  );
}

function EventPicker({ selected, onChange, disabled }: { selected: WebhookEventType[]; onChange: (next: WebhookEventType[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="col" style={{ gap: 12 }} disabled={disabled}>
      <legend className="sr-only">보낼 이벤트 고르기</legend>
      {EVENT_TYPE_OPTIONS.map((e) => (
        <label key={e.type} className="check-row">
          <input className="cb" type="checkbox" checked={selected.includes(e.type)} onChange={() => onChange(toggleEvent(selected, e.type))} />
          <span className="col" style={{ gap: 2 }}>
            <span>
              {e.label} <span className="t-xs muted mono">{e.type}</span>
            </span>
            <span className="t-sm muted">{e.desc}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
