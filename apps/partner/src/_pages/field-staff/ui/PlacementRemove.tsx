'use client';
// SCR-037 [배치 빼기](openapi deletePartnerEventDevicePlacement). 잘못 배치한 기기를 이 회차에서 뺀다. 로그인한 적이 있는 기기는 서버가 거절한다.
// 답을 잃었거나 다른 사람이 먼저 고쳤으면 다시 읽어, 이미 빠졌으면 끝난 것으로 본다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { removeDevicePlacement } from '@/shared/api/partner-live';
import { isAnswerLost, isPreconditionFailed } from '@/shared/api/problem';
import { gateStatusQuery } from '@/shared/api/queries/events';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { placementOf } from '../model/gate-view';
import type { OpsPlacementView } from '../model/ops-view';
import { removalRefusalText } from '../model/placement';

export interface PlacementRemoveProps {
  eventId: string;
  placement: OpsPlacementView;
  onClose: () => void;
  onDone: (text: string) => void;
}

export function PlacementRemove({ eventId, placement, onClose, onDone }: PlacementRemoveProps) {
  const [version, setVersion] = useState(placement.version ?? 0);
  const [error, setError] = useState<string | null>(null);
  const { isSending, send } = useSending();
  const queryClient = useQueryClient();
  const done = () => onDone(`${placement.device}을(를) 이 회차의 배치에서 뺐습니다.`);

  async function submit() {
    setError(null);
    try {
      await removeDevicePlacement(eventId, placement.key, version);
    } catch (e) {
      return explain(e);
    }
    done();
  }

  async function explain(e: unknown) {
    if (!isAnswerLost(e) && !isPreconditionFailed(e)) return setError(removalRefusalText(e));
    const query = gateStatusQuery(eventId);
    try {
      await queryClient.cancelQueries({ queryKey: query.queryKey });
      const now = placementOf(await queryClient.fetchQuery(query), placement.key);
      if (!now || now.zone === null) return done();
      setVersion(now.version ?? 0);
      setError(`아직 빠지지 않았습니다. 지금 배치는 ${now.zone} · ${now.mode ?? '입장'}입니다. 그래도 빼려면 다시 눌러 주세요.`);
    } catch {
      setError('빠졌는지 확인하지 못했습니다. 이 창을 닫고 기기 배치 표를 확인해 주세요.');
    }
  }

  return (
    <ConfirmDialog title={`${placement.device}을(를) 이 회차에서 뺄까요?`} confirmLabel="배치 빼기" isBusy={isSending} onCancel={onClose} onConfirm={() => void send(submit)}>
      <p>
        지금 배치: {placement.zone} · {placement.mode ?? '입장'}. 빼면 이 회차의 준비 상태에서 사라지고 이 기기로는 검표할 수 없습니다. 나중에 다시 배치할 수 있습니다.
      </p>
      {error ? (
        <p className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}
