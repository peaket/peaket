// 판매 일시정지 확인 창에 회차 이름을 이어 준다. 이름을 읽지 못해도 창은 열린다(판매를 멈추는 일이 회차 목록 서버에 매이지 않게).
import { useQuery } from '@tanstack/react-query';
import { eventLabelOf, EventName } from '@/features/event-picker';
import { opsEventQuery } from '@/shared/api/ops-events-query';
import type { CommandDraft } from '../model/command-form';
import { KillSwitchConfirm } from './connected/KillSwitchConfirm';

export interface KillSwitchDialogProps {
  draft: Extract<CommandDraft, { kind: 'KILL_SWITCH' }>;
  busy: boolean;
  onConfirm(reason: string): void;
  onClose(): void;
}

export function KillSwitchDialog({ draft, busy, onConfirm, onClose }: KillSwitchDialogProps) {
  const eventId = draft.scope === 'EVENT' ? (draft.eventId ?? '') : '';
  const moreEventIds = draft.scope === 'EVENT' ? (draft.moreEventIds ?? []) : [];
  const { data: event } = useQuery({ ...opsEventQuery(eventId), enabled: eventId !== '' });
  return (
    <KillSwitchConfirm
      scope={draft.scope}
      eventTitle={event?.title}
      eventLabel={event ? eventLabelOf(event) : undefined}
      moreEvents={moreEventIds.map((id) => (
        <EventName key={id} eventId={id} />
      ))}
      initialReason={draft.reason}
      busy={busy}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
