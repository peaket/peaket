// CMP-083 단계 시각표의 그림(d5 §7.19 ⑨). 계정 줄마다 단계를 가로 시간축의 점으로 찍고 뒤에 정상 범위 띠를 깐다.
// 점에는 단계 번호를, 줄 아래에는 표시의 글자를 함께 적어 색만으로 가르지 않는다. 그림이 싣는 값은 읽어 주는 글로도 준다.
import { purchaseVsLimit } from '@/entities/fraud-case';
import { STEP_LABEL, STEPS, marksOf, normalRange, offsetText, stepOf, timeRange, type AccountSteps, type StepTimes } from '../model/step-times';
import { OpenButton, StepMarks, type StepListProps } from './StepTable';

export type StepTimelineProps = StepListProps;

const WIDTH = 600;
const HEIGHT = 36;
const PAD = 14;
const MIDDLE = HEIGHT / 2;

type Axis = (atMs: number) => number;

function axisOf(accounts: readonly AccountSteps[]): { x: Axis; startMs: number; endMs: number } {
  const { startMs, endMs } = timeRange(accounts);
  const within = (v: number) => Math.min(1, Math.max(0, v));
  return { startMs, endMs, x: (atMs) => PAD + within((atMs - startMs) / (endMs - startMs)) * (WIDTH - PAD * 2) };
}

export function StepTimeline({ times, accounts, nameOf, openId, onToggle, renderOpen }: StepTimelineProps) {
  // 정렬을 바꿔도 축이 움직이지 않게 받은 계정 전부로 잡는다
  const { x, startMs, endMs } = axisOf(times.accounts);
  return (
    <div className="col" style={{ gap: 8 }}>
      <ol className="legend" aria-label="점의 번호">
        {STEPS.map((step, i) => <li className="legend-item" key={step}><span className="fraud-step-dot">{i + 1}</span>{STEP_LABEL[step]}</li>)}
        <li className="legend-item"><span className="fraud-step-band" aria-hidden="true" />정상 범위</li>
      </ol>
      <div className="row between t-xs muted mono"><span>{offsetText(startMs)}</span><span>{offsetText(endMs)}</span></div>
      <ul className="col" style={{ gap: 8 }} aria-label="계정마다의 단계 시각">
        {accounts.map((a) => (
          <li key={a.accountId} className="card-flat pad col" style={{ gap: 6 }}>
            <span className="row between wrap" style={{ gap: 8 }}>
              <span className="t-sm"><b>{nameOf(a.accountId)}</b> · {purchaseVsLimit(a.purchaseCount, a.limitPerPerson)} · 여정 {a.journeyCount}개</span>
              <OpenButton name={nameOf(a.accountId)} isOpen={openId === a.accountId} onClick={() => onToggle(a.accountId)} />
            </span>
            <Track account={a} times={times} x={x} />
            <MarkedSteps account={a} />
            {openId === a.accountId ? renderOpen(a.accountId) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

const describe = (a: AccountSteps): string =>
  a.steps.length === 0 ? '단계 기록이 없습니다' : STEPS.flatMap((name) => { const s = stepOf(a, name); return s ? [`${STEP_LABEL[name]} ${offsetText(s.atMs)}`] : []; }).join(', ');

function Track({ account, times, x }: { account: AccountSteps; times: StepTimes; x: Axis }) {
  return (
    <svg className="fraud-step-track" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={describe(account)}>
      <line x1={PAD} x2={WIDTH - PAD} y1={MIDDLE} y2={MIDDLE} stroke="var(--border)" />
      {STEPS.map((step) => {
        const range = normalRange(account, times, step);
        return range ? <rect key={step} x={x(range.fromMs)} width={Math.max(1, x(range.toMs) - x(range.fromMs))} y={6} height={HEIGHT - 12} fill="var(--success)" opacity={0.14} /> : null;
      })}
      {STEPS.map((name, i) => {
        const step = stepOf(account, name);
        if (!step) return null;
        const isMarked = marksOf(step).length > 0;
        return (
          <g key={name}>
            <circle cx={x(step.atMs)} cy={MIDDLE} r={10} fill={isMarked ? 'var(--danger)' : 'var(--link)'} stroke="var(--surface)" strokeWidth={2} />
            <text x={x(step.atMs)} y={MIDDLE + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--surface)">{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}

function MarkedSteps({ account }: { account: AccountSteps }) {
  const marked = STEPS.flatMap((name) => {
    const step = stepOf(account, name);
    return step && marksOf(step).length > 0 ? [{ name, step }] : [];
  });
  if (marked.length === 0) return null;
  return (
    <ul className="row wrap t-xs" style={{ gap: '4px 12px' }}>
      {marked.map(({ name, step }) => <li key={name} className="row" style={{ gap: 4 }}>{STEP_LABEL[name]} <StepMarks step={step} /></li>)}
    </ul>
  );
}
