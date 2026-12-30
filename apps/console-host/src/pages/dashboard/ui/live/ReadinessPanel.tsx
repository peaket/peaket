// T-30분 점검 탭: GET /v1/ops/events/{eventId}/readiness로 채우고, 위젯 흐름(ops-readiness.checklist)의 항목·미리 보기로 바꾼다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readinessQuery } from '@/shared/api/readiness-query';
import { ReadFailed, ReadPending } from '../ReadState';
import { EntryHoldDialog } from './EntryHoldDialog';
import { FreshnessBadge } from './frame';
import { JudgementDialog } from './JudgementDialog';
import { itemLabel, ReadinessChecklist, type Readiness } from './ReadinessChecklist';
import { useWidgetResult } from './use-widget-result';

type ChecklistValue = Partial<Pick<Readiness, 'items' | 'preview'>> & { at?: string };

const holdReasonOf = (failed: readonly string[]): string => (failed.length > 0 ? `오픈 전 점검 실패: ${failed.map(itemLabel).join(', ')}` : '오픈 전 점검에서 No-Go로 판정');

export function ReadinessPanel({ eventId, role }: { eventId: string; role: string }) {
  const { data, isPending, refetch } = useQuery(readinessQuery(eventId));
  const { value: live } = useWidgetResult<ChecklistValue>('ops-readiness.checklist', eventId);
  const [isJudging, setJudging] = useState(false);
  const [isHolding, setHolding] = useState(false);
  const [recorded, setRecorded] = useState<'go' | 'no-go' | null>(null);

  if (isPending) return <ReadPending text="점검 값을 불러오는 중입니다…" />;
  if (!data) return <ReadFailed text="점검 값을 불러오지 못했습니다." onRetry={() => void refetch()} />;
  const readiness = data as Readiness;
  // 흐름이 원천 실패를 주면 앞서 받은 항목을 그대로 둔다
  const shown = live?.items && live.preview ? { ...readiness, items: live.items, preview: live.preview } : readiness;
  return (
    <>
      {recorded ? (
        <div className="banner banner-success" role="status">
          <div className="banner-body">{recorded === 'go' ? 'Go로 기록했습니다.' : 'No-Go로 기록했습니다. 들여보내기를 멈추는 명령을 보내지 않으면 오픈은 예정대로 열립니다.'}</div>
        </div>
      ) : null}
      <ReadinessChecklist
        readiness={shown}
        role={role}
        status={<FreshnessBadge at={live?.at} />}
        onJudge={() => {
          setRecorded(null);
          setJudging(true);
        }}
        onHold={() => setHolding(true)}
      />
      {isJudging ? (
        <JudgementDialog
          readiness={shown}
          onClose={() => setJudging(false)}
          onRecorded={(verdict) => {
            setJudging(false);
            setRecorded(verdict);
            setHolding(verdict === 'no-go');
          }}
        />
      ) : null}
      {isHolding ? <EntryHoldDialog eventId={eventId} defaultReason={holdReasonOf(shown.preview.failedRequired)} onClose={() => setHolding(false)} /> : null}
    </>
  );
}
