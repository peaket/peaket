// SCR-071 ⑨ 단계 시각표의 표와 휴대폰 카드. 그림(StepTimeline)과 내용이 같다.
import { Fragment, type ReactNode } from 'react';
import { purchaseVsLimit } from '@/entities/fraud-case';
import { STEP_LABEL, STEPS, marksOf, offsetText, stepOf, tookText, type AccountStep, type AccountSteps, type StepTimes } from '../model/step-times';

/** 그림·표·카드가 함께 받는 값 */
export interface StepListProps {
  times: StepTimes;
  accounts: readonly AccountSteps[];
  nameOf(accountId: string): string;
  openId: string | null;
  onToggle(accountId: string): void;
  renderOpen(accountId: string): ReactNode;
}
export type StepTableProps = StepListProps;
export type StepCardsProps = StepListProps;

export function StepMarks({ step }: { step: AccountStep }) {
  return marksOf(step).map((mark) => <span key={mark} className={mark === '빠름' ? 'badge badge-warning' : 'badge badge-danger'}>{mark}</span>);
}

export function OpenButton({ name, isOpen, onClick }: { name: string; isOpen: boolean; onClick(): void }) {
  return (
    <button className="btn btn-outline btn-sm" type="button" aria-expanded={isOpen} aria-label={`${name} ${isOpen ? '접기' : '펼치기'}`} onClick={onClick}>
      {isOpen ? '접기' : '펼치기'}
    </button>
  );
}

function StepCell({ step }: { step: AccountStep | undefined }) {
  if (!step) return <span className="muted">기록 없음</span>;
  return (
    <span className="col" style={{ gap: 2 }}>
      <span className="mono nowrap">{offsetText(step.atMs)}</span>
      {step.tookMs === null ? null : <span className="t-xs muted">{tookText(step.tookMs)} 걸림</span>}
      <span className="row wrap" style={{ gap: 4 }}><StepMarks step={step} /></span>
    </span>
  );
}

export function StepTable({ accounts, nameOf, openId, onToggle, renderOpen }: StepTableProps) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table" style={{ minWidth: 860 }}>
        <caption className="sr-only">계정마다 판매 시작부터 단계를 밟은 시각과 바로 앞 단계부터 걸린 시간</caption>
        <thead>
          <tr>
            <th scope="col">계정</th>
            {STEPS.map((step) => <th key={step} scope="col">{STEP_LABEL[step]}</th>)}
            <th scope="col">구매 대 한도</th>
            <th scope="col">여정</th>
            <th scope="col"><span className="sr-only">펼치기</span></th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <Fragment key={a.accountId}>
              <tr>
                <th scope="row">{nameOf(a.accountId)}</th>
                {STEPS.map((step) => <td key={step}><StepCell step={stepOf(a, step)} /></td>)}
                <td className="nowrap">{purchaseVsLimit(a.purchaseCount, a.limitPerPerson)}</td>
                <td className="nowrap">{a.journeyCount}개</td>
                <td><OpenButton name={nameOf(a.accountId)} isOpen={openId === a.accountId} onClick={() => onToggle(a.accountId)} /></td>
              </tr>
              {openId === a.accountId ? <tr><td colSpan={STEPS.length + 4}>{renderOpen(a.accountId)}</td></tr> : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StepCards({ accounts, nameOf, openId, onToggle, renderOpen }: StepCardsProps) {
  return (
    <ul className="col" style={{ gap: 8 }} aria-label="계정마다의 단계 시각">
      {accounts.map((a) => (
        <li key={a.accountId} className="card-flat pad col" style={{ gap: 8 }}>
          <span className="row between" style={{ gap: 8 }}>
            <span className="t-sm fw-b">{nameOf(a.accountId)} · {purchaseVsLimit(a.purchaseCount, a.limitPerPerson)}</span>
            <OpenButton name={nameOf(a.accountId)} isOpen={openId === a.accountId} onClick={() => onToggle(a.accountId)} />
          </span>
          <dl className="kv">
            {STEPS.map((step) => <Fragment key={step}><dt>{STEP_LABEL[step]}</dt><dd><StepCell step={stepOf(a, step)} /></dd></Fragment>)}
            <dt>여정</dt>
            <dd>{a.journeyCount}개</dd>
          </dl>
          {openId === a.accountId ? renderOpen(a.accountId) : null}
        </li>
      ))}
    </ul>
  );
}
