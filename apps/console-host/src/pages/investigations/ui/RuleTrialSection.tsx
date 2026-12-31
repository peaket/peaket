// SCR-070 ⑥ 규칙 돌려 보기: 바꿀 값, 지난 시험, 고른 시험의 결과와 걸린 목록(forensic-replay §2.4, ADR-0701).
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Widget } from '@peaket/ds/Widget';
import { BigScreenNote } from '@/features/screen-access';
import { failureOf } from '@/shared/api/ops-read';
import { ruleTrialsQuery } from '../model/rule-trial-queries';
import { startBlock } from '../model/rule-trials';
import type { InvestigationDesk } from '../model/use-investigation-desk';
import { ListReading } from './ListReading';
import { TrialForm } from './TrialForm';
import { TrialHistory } from './TrialHistory';
import { TrialResultSection } from './TrialResultSection';

export interface RuleTrialSectionProps {
  eventId: string;
  desk: InvestigationDesk;
  isPhone: boolean;
}

export function RuleTrialSection({ eventId, desk, isPhone }: RuleTrialSectionProps) {
  const read = useInfiniteQuery(ruleTrialsQuery(eventId));
  /** 고르지 않으면 가장 새 시험을 보인다 */
  const [chosenId, setChosenId] = useState<string | null>(null);

  if (read.isLoadingError && failureOf(read.error).type === 'fraud-rule-trial-disabled') {
    return <Widget title="규칙 돌려 보기"><p className="t-sm">이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다</p></Widget>;
  }
  const { trials = [], rules } = read.data ?? {};
  const chosen = trials.find((t) => t.trialId === chosenId) ?? trials[0];
  const blocked = rules ? startBlock(rules) : null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <Widget title="규칙 돌려 보기" bodyGap={12}>
        <p className="t-sm muted">후보 묶음 규칙의 기준값을 바꿔 이 회차의 지난 기록에 돌려 봅니다. 저장된 후보와 사건, 팬 계정과 표는 바뀌지 않습니다.</p>
        {blocked ? <p className="banner banner-info" role="status">{blocked}</p> : null}
        {rules && !blocked && !isPhone ? <TrialForm eventId={eventId} rules={rules} desk={desk} onStarted={() => setChosenId(null)} /> : null}
        {rules && !blocked && isPhone ? <BigScreenNote what="기준값을 바꿔 돌리는 일은 태블릿이나 데스크톱에서 합니다" /> : null}
        <p className="banner banner-warning" role="note">아무도 찾지 못한 부정 예매는 기록에 없어 이 결과에 나오지 않습니다. 규칙은 이 숫자만으로 정하지 않습니다</p>
      </Widget>
      {chosen ? <TrialResultSection key={chosen.trialId} eventId={eventId} trial={chosen} desk={desk} isPhone={isPhone} /> : null}
      <Widget title="지난 시험" bodyGap={12}>
        <ListReading label="지난 시험" read={read}>
          {trials.length === 0 ? <p className="t-sm muted">이 회차에서 돌린 시험이 없습니다</p> : <TrialHistory trials={trials} chosenId={chosen?.trialId ?? null} onChoose={setChosenId} />}
        </ListReading>
      </Widget>
    </div>
  );
}
