// SCR-071 ⑨ 단계 시각표: 정상 범위, 계정마다 단계의 시각, 그림과 표 바꾸기, 계정 하나 펼치기(forensic-replay §2.3, FX-T25).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { Widget } from '@peaket/ds/Widget';
import { failureOf } from '@/shared/api/ops-read';
import { stepTimesQuery } from '../model/case-queries';
import { accountName, workbenchProblem, type CaseDetail } from '../model/investigation-case';
import { STEP_LABEL, STEP_SORTS, STEPS, baselineOf, baselineText, sortedAccounts, type StepSort, type StepTimes } from '../model/step-times';
import { MemberJourneys } from './MemberJourneys';
import { StepCards, StepTable } from './StepTable';
import { StepTimeline } from './StepTimeline';

export interface StepTimesSectionProps {
  detail: CaseDetail;
  isPhone: boolean;
}

const TITLE = '단계 시각표';

export function StepTimesSection({ detail, isPhone }: StepTimesSectionProps) {
  const read = useQuery(stepTimesQuery(detail.caseId));
  if (read.isLoadingError) {
    // 보존 기간이 지난 기록(410)은 다시 읽어도 같다
    const isExpired = failureOf(read.error).status === 410;
    return (
      <Widget title={TITLE}>
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">단계 시각표를 불러오지 못했습니다. {workbenchProblem(read.error)}</div>
          {isExpired ? null : <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>}
        </div>
      </Widget>
    );
  }
  if (!read.data) return <Widget title={TITLE}><Skeleton height={240} /></Widget>;
  return <StepTimesView detail={detail} times={read.data} isPhone={isPhone} />;
}

function StepTimesView({ detail, times, isPhone }: StepTimesSectionProps & { times: StepTimes }) {
  const [isPicture, setPicture] = useState(true);
  const [sort, setSort] = useState<StepSort>('HOLD_TRY');
  /** 한 번에 한 계정만 펼친다. 행동 요약을 계정끼리 나란히 놓지 않게 한다(ADR-0173 결정 5) */
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (accountId: string) => setOpenId((now) => (now === accountId ? null : accountId));

  const list = {
    times,
    accounts: sortedAccounts(times.accounts, sort),
    nameOf: (accountId: string) => accountName(detail.members, accountId),
    openId,
    onToggle: toggle,
    renderOpen: (accountId: string) => <MemberJourneys caseId={detail.caseId} accountId={accountId} />,
  };
  const List = isPhone ? StepCards : isPicture ? StepTimeline : StepTable;

  return (
    <Widget
      title={TITLE}
      bodyGap={12}
      actions={
        <>
          <label className="row" style={{ gap: 6 }}>
            <span className="t-xs muted">정렬</span>
            <select className="input input-sm" value={sort} onChange={(e) => setSort(e.target.value as StepSort)}>
              {STEP_SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          {isPhone ? null : (
            <button className="btn btn-text btn-sm" type="button" onClick={() => setPicture((v) => !v)}>{isPicture ? '표로 보기' : '그림으로 보기'}</button>
          )}
        </>
      }
    >
      <p className="t-sm muted">판매 시작(T)부터 계정마다 언제 움직였는지 봅니다. 여정이 여럿이면 판매까지 간 가장 이른 여정을 보입니다.</p>
      <Baselines times={times} />
      {times.truncated ? <p className="banner banner-info" role="status">계정이 많아 앞의 200개만 보입니다</p> : null}
      {times.accounts.length === 0 ? <p className="t-sm muted">이 사건에 남은 계정이 없습니다.</p> : <List {...list} />}
      <ul className="t-xs muted col" style={{ gap: 2 }}>
        <li>단계 시각은 서로 다른 서버가 찍어 0.1초 안의 앞뒤는 알 수 없습니다</li>
        <li>{'<빠름>은 이 회차에서 가장 빠른 1%라는 뜻이고 규칙에 걸렸다는 뜻이 아닙니다'}</li>
        <li>{'<같은 때>는 0.2초 안에 같은 단계를 밟은 이 사건의 계정 수입니다'}</li>
      </ul>
    </Widget>
  );
}

/** 정상 범위 줄: 단계마다 그 회차 모든 여정의 걸린 시간 */
function Baselines({ times }: { times: StepTimes }) {
  return (
    <dl className="fraud-baselines" aria-label="이 회차의 정상 범위(가장 빠른 1% · 가운데 · 가장 느린 1%)">
      {STEPS.map((step) => (
        <div key={step}>
          <dt className="t-xs muted">{STEP_LABEL[step]}</dt>
          <dd className="t-sm">{baselineText(baselineOf(times, step))}</dd>
        </div>
      ))}
    </dl>
  );
}
