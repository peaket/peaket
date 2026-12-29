// 비율 막대. 기준이 있으면 그 자리에 세로선을 긋는다. 상태는 옆의 글자(정상·주의·위험)가 말하고 색은 거든다.
import type { MetricTone } from '../../model/metric-values';

export interface MeterProps {
  label: string;
  /** 0~1. 넘으면 가득 찬 것으로 그린다 */
  ratio: number;
  /** 기준 자리(0~1) */
  limit?: number | undefined;
  /** 없으면 상태가 아닌 양이라 기본색이다 */
  tone?: MetricTone | undefined;
}

const percentOf = (ratio: number): number => Math.round(Math.min(1, Math.max(0, ratio)) * 100);

export function Meter({ label, ratio, limit, tone }: MeterProps) {
  const percent = percentOf(ratio);
  return (
    <div className={`dash-meter${tone ? ` is-${tone}` : ''}`} role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <span className="dash-meter-fill" style={{ width: `${percent}%` }} />
      {limit === undefined ? null : <span className="dash-meter-limit" style={{ left: `${percentOf(limit)}%` }} />}
    </div>
  );
}
