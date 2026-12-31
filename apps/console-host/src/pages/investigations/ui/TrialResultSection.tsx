// SCR-070 ⑥ 고른 시험의 결과 수와 걸린 목록, 결정 남기기.
import { useState } from 'react';
import { Widget } from '@peaket/ds/Widget';
import { useOpsSession } from '@/shared/api/session-query';
import { changesText, checkedText, failureText, isRunning, type Trial, type TrialResult } from '../model/rule-trials';
import type { InvestigationDesk } from '../model/use-investigation-desk';
import { TrialClusterList } from './TrialClusterList';
import { TrialDecisionDialog } from './TrialDecisionDialog';

export interface TrialResultSectionProps {
  eventId: string;
  trial: Trial;
  desk: InvestigationDesk;
  isPhone: boolean;
}

export function TrialResultSection({ eventId, trial, desk, isPhone }: TrialResultSectionProps) {
  const { result: session } = useOpsSession();
  const [isDeciding, setDeciding] = useState(false);
  const { result } = trial;
  // 결정 기록은 commander만 쓴다
  const canDecide = session?.kind === 'session' && session.session.role === 'commander';

  return (
    <Widget
      title="시험 결과"
      bodyGap={12}
      actions={result && canDecide && !isPhone ? <button className="btn btn-outline btn-sm" type="button" onClick={() => setDeciding(true)}>결정 남기기</button> : undefined}
    >
      <p className="t-sm fw-b">{changesText(trial)}</p>
      {isRunning(trial) ? <p className="banner banner-info" role="status">지난 기록으로 계산하고 있습니다. 끝나면 여기에 나옵니다</p> : null}
      {trial.status === 'FAILED' ? <p className="banner banner-warning" role="alert">{failureText(trial.failureReason)}</p> : null}
      {result ? <Counts result={result} /> : null}
      {result && trial.listAvailable ? <TrialClusterList trialId={trial.trialId} desk={desk} isPhone={isPhone} /> : null}
      {result && !trial.listAvailable ? <p className="t-sm muted">걸린 목록은 보존 기간이 지나 지웠습니다. 결과 수만 남아 있습니다</p> : null}
      {isDeciding ? <TrialDecisionDialog eventId={eventId} trial={trial} desk={desk} onClose={() => setDeciding(false)} /> : null}
    </Widget>
  );
}

function Counts({ result: r }: { result: TrialResult }) {
  return (
    <dl className="kv">
      <dt>후보 묶음</dt>
      <dd>{r.baseClusterCount} → {r.changedClusterCount} · 새로 걸림 {r.addedCount} · 빠짐 {r.droppedCount}</dd>
      <dt>조치로 끝난 사건</dt>
      <dd>{r.actionedCaseCount}건 가운데 {r.actionedCaseFound}건을 찾음 · {r.actionedCaseCount - r.actionedCaseFound}건을 놓침</dd>
      <dt>정상으로 끝난 사건</dt>
      <dd>{r.clearedCaseCount}건 가운데 {r.clearedCaseCaught}건을 다시 거는 셈</dd>
      <dt>아직 모르는 묶음</dt>
      <dd>새로 걸렸지만 조사한 적이 없는 묶음 {r.unknownAddedCount}개. 맞는지 틀린지 모릅니다</dd>
      <dt>확인</dt>
      <dd>{checkedText(r)}</dd>
    </dl>
  );
}
