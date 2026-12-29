// T-30분 점검 탭: GET /v1/ops/events/{eventId}/readiness로 채우고, 위젯 흐름(ops-readiness.checklist)의 항목·미리 보기로 바꾼다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readinessQuery } from '@/shared/api/readiness-query';
import { ReadFailed, ReadPending } from '../ReadState';
import { FreshnessBadge } from './frame';
import { JudgementDialog } from './JudgementDialog';
import { ReadinessChecklist, type Readiness } from './ReadinessChecklist';
import { useWidgetResult } from './use-widget-result';

type ChecklistValue = Partial<Pick<Readiness, 'items' | 'preview'>> & { at?: string };

export function ReadinessPanel({ eventId, role }: { eventId: string; role: string }) {
  const { data, isPending, refetch } = useQuery(readinessQuery(eventId));
  const { value: live } = useWidgetResult<ChecklistValue>('ops-readiness.checklist', eventId);
  const [isJudging, setJudging] = useState(false);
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
          <div className="banner-body">{recorded === 'go' ? 'Go로 기록했습니다.' : 'No-Go로 기록했습니다. 대기열 들여보내기 멈춤(명령 2)과 공지(명령 7)를 준비해 주세요.'}</div>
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
      />
      {isJudging ? (
        <JudgementDialog
          readiness={shown}
          onClose={() => setJudging(false)}
          onRecorded={(verdict) => {
            setJudging(false);
            setRecorded(verdict);
          }}
        />
      ) : null}
    </>
  );
}
