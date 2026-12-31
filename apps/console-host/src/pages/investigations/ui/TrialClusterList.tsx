// SCR-070 ⑥ 걸린 목록: 새로 걸린 묶음과 빠진 묶음, 확인 결과, 사건 만들기(ADR-0668). 취소·이용 제한 단추는 두지 않는다.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { Skeleton } from '@peaket/ds/Skeleton';
import { caseName, linkKindsText, purchaseVsLimit, signalsText } from '@/entities/fraud-case';
import { investigationsProblem } from '../model/investigations';
import { ruleTrialsChanged, trialClustersQuery } from '../model/rule-trial-queries';
import { VERDICTS, membersText, type TrialCluster, type Verdict } from '../model/rule-trials';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';
import { CreateCaseDialog } from './CreateCaseDialog';

export interface TrialClusterListProps {
  trialId: string;
  desk: InvestigationDesk;
  isPhone: boolean;
}

const KINDS = [
  { kind: 'ADDED', label: '새로 걸림', empty: '새로 걸린 묶음이 없습니다' },
  { kind: 'DROPPED', label: '빠짐', empty: '빠진 묶음이 없습니다' },
] as const;

export function TrialClusterList({ trialId, desk, isPhone }: TrialClusterListProps) {
  const client = useQueryClient();
  const read = useQuery(trialClustersQuery(trialId));
  const [kind, setKind] = useState<(typeof KINDS)[number]['kind']>('ADDED');
  const [creatingFrom, setCreatingFrom] = useState<TrialCluster | null>(null);
  const [error, setError] = useState('');

  if (read.isLoadingError) {
    return (
      <div className="banner banner-warning" role="alert">
        <div className="banner-body">걸린 목록을 불러오지 못했습니다. {investigationsProblem(read.error)}</div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
      </div>
    );
  }
  if (!read.data) return <Skeleton height={120} />;

  const choose = async (row: TrialCluster, verdict: Verdict) => {
    setError('');
    const result = await desk.run(async () => {
      const { createOpsFraudRuleTrialVerdict } = await investigations();
      return createOpsFraudRuleTrialVerdict(row.rowId, { verdict });
    });
    if (!result.isDone) return setError(result.message);
    await ruleTrialsChanged(client);
  };
  const rows = read.data.filter((r) => r.kind === kind);

  return (
    <section className="col" style={{ gap: 10 }} aria-label="걸린 목록">
      <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="걸린 목록 고르기">
        {KINDS.map((k) => (
          <button key={k.kind} className="chip" type="button" aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}>{k.label} {read.data.filter((r) => r.kind === k.kind).length}</button>
        ))}
      </div>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      {rows.length === 0 ? <p className="t-sm muted">{KINDS.find((k) => k.kind === kind)!.empty}</p> : null}
      <ul className="col" style={{ gap: 8 }}>
        {rows.map((row) => (
          <li key={row.rowId} className="card-flat pad col" style={{ gap: 8 }}>
            <TrialRow row={row} />
            <div className="row between wrap" style={{ gap: 8, alignItems: 'center' }}>
              <VerdictButtons row={row} isBusy={desk.isBusy} onChoose={(v) => void choose(row, v)} />
              {row.kind === 'ADDED' && !row.caseId && !isPhone ? <button className="btn btn-secondary btn-sm" type="button" disabled={desk.isBusy} onClick={() => setCreatingFrom(row)}>사건 만들기</button> : null}
              {row.caseId ? <Link className="link-more t-sm" to={`/investigations/${row.caseId}`}>{caseName(row.caseId)}<i className="ic ic-chevron-right" aria-hidden="true" /></Link> : null}
            </div>
          </li>
        ))}
      </ul>
      <p className="t-xs muted">이 화면에서는 예매를 취소하거나 이용을 제한할 수 없습니다. 목록을 본 기록이 남습니다</p>
      {creatingFrom ? <CreateCaseDialog cluster={creatingFrom} source={{ ruleTrialClusterId: creatingFrom.rowId }} desk={desk} onClose={() => setCreatingFrom(null)} /> : null}
    </section>
  );
}

function TrialRow({ row }: { row: TrialCluster }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="row between" style={{ gap: 8 }}>
        <span className="t-sm fw-b">계정 {row.accountCount}개 · {purchaseVsLimit(row.purchaseCount, row.limitPerPerson)}</span>
        <CaseStatusBadge variant="score" value={row.scoreBand} />
      </span>
      <span className="t-xs muted mono">{membersText(row)}</span>
      <span className="t-sm">걸린 이유: {signalsText(row.signals)} · 공유 속성 {linkKindsText(row.sharedAttributes)}</span>
    </div>
  );
}

function VerdictButtons({ row, isBusy, onChoose }: { row: TrialCluster; isBusy: boolean; onChoose(v: Verdict): void }) {
  return (
    <span className="row wrap" style={{ gap: 6, alignItems: 'center' }} role="group" aria-label="확인 결과">
      {VERDICTS.map((v) => (
        <button key={v.value} className="chip" type="button" aria-pressed={row.verdict === v.value} disabled={isBusy} onClick={() => onChoose(v.value)}>{v.label}</button>
      ))}
    </span>
  );
}
