// 실행 전 모의(dry-run) 판(F-03-4 T1, C-T6 ②). control-tower §4 두 갈래: 센 값은 원천·센 시각과 함께, 예측 값은 식·넣은 값·가정과 함께.
// 세지 못한 값은 '세지 못함'과 까닭으로만 그리고 0이나 빈 숫자로 그리지 않는다. 모든 값은 글자로만 그린다(ASVS v5.0.0-1.2.1).
// 승인자와 감사 화면도 접수 때 남긴 기록을 빼거나 더하지 않고 이 판으로 본다(d2 §3.5).
import { kstExact } from '@/shared/lib/kst';
import type { DryRunView } from '../model/dry-run';
import { assumptionText, formulaText, limitTexts, sourceText, unavailableText, valueLabel } from '../model/dry-run-text';

export interface DryRunPanelProps {
  view: DryRunView;
}

const num = (v: number) => (Number.isFinite(v) ? v.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : '—');

const APPROVAL_TEXT: Record<DryRunView['approval'], string> = {
  none: '승인 없이 바로 실행합니다(총괄 책임자 1인)',
  one: '1인 실행입니다',
  two: '2인 승인입니다(요청자가 아닌 운영자가 승인해야 실행됩니다)',
};

/** 대역 차단은 닿는 요청 수를 셀 수 없다. 접속 주소가 남는 기록은 법으로 정한 접속기록뿐이고 명령에는 쓰지 않는다(ADR-0678 결정 4) */
const BLOCK_REACH_KEYS = ['requests5m', 'entryAttempts5m'];

function UncountableBlock() {
  return (
    <div className="banner banner-warning" role="note" aria-label="승인하기 전에 볼 것">
      <div className="banner-body t-sm col" style={{ gap: 6 }}>
        <span className="banner-title">이 대역에서 오는 요청이 몇 건인지는 셀 수 없습니다</span>
        <span>접속 주소를 명령에 쓸 수 있게 모아 둔 곳이 없습니다. 0건이라는 뜻이 아닙니다. 승인하는 분은 아래를 직접 확인해 주세요.</span>
        <ul className="col" style={{ gap: 2, paddingLeft: 18, listStyle: 'disc' }}>
          <li>사유에 이 대역을 막는 근거(경보, 공격 기록, 기관 공문)가 적혀 있는가</li>
          <li>대역이 근거보다 넓지 않은가. IPv4 /16은 주소 6만 5천여 개이고, 숫자가 1 줄 때마다 두 배가 된다</li>
          <li>회사·학교·통신사처럼 많은 사람이 주소 하나를 함께 쓰는 곳이 아닌가</li>
          <li>만료 시각이 필요한 만큼만 짧은가</li>
        </ul>
        <span>걸고 나면 10분 동안 추가 검증 통과율과 이의 제기로 사람을 막고 있지 않은지 볼 수 있습니다.</span>
      </div>
    </div>
  );
}

export function DryRunPanel({ view }: DryRunPanelProps) {
  const uncounted = view.unavailable.filter((u) => !BLOCK_REACH_KEYS.includes(u.key));
  const isReachUnknown = uncounted.length < view.unavailable.length;
  const limits = limitTexts(view.limits);
  return (
    <section className="col" style={{ gap: 10 }} aria-label="실행 전 모의 결과">
      <p className="t-sm">
        {APPROVAL_TEXT[view.approval]}
        {view.reauth ? ' · 보내기 전에 다시 인증합니다' : ''}
      </p>
      {view.protectedHits.length > 0 ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body t-sm">
            <span className="banner-title">보호하는 대역이 들어 있어 2인 승인이 필요합니다</span>
            {view.protectedHits.map((h) => `${h.value}(${h.label})`).join(', ')}
          </div>
        </div>
      ) : null}
      {view.counted.length > 0 ? (
        <div>
          <h4 className="t-xs fw-b">지금 센 값</h4>
          <ul className="cmd-facts">
            {view.counted.map((c) => (
              <li key={c.key}>
                {valueLabel(c.key)} <strong>{num(c.value)}</strong>
                <span className="muted"> · {sourceText(c.source)}에서 {kstExact(c.measuredAt)}에 셈</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.predicted.length > 0 ? (
        <div>
          <h4 className="t-xs fw-b">예측 값(식으로 계산한 값)</h4>
          <ul className="cmd-facts">
            {view.predicted.map((p) => (
              <li key={p.key}>
                {valueLabel(p.key)} <strong>{num(p.value)}</strong>
                <span className="muted" style={{ display: 'block' }}>식: {formulaText(p.formula)}</span>
                {p.inputs.length > 0 ? <span className="muted" style={{ display: 'block' }}>넣은 값: {p.inputs.map(([k, v]) => `${valueLabel(k)} ${num(v)}`).join(', ')}</span> : null}
                {p.assumptions.length > 0 ? <span className="muted" style={{ display: 'block' }}>가정: {p.assumptions.map(assumptionText).join(' / ')}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {isReachUnknown ? <UncountableBlock /> : null}
      {uncounted.length > 0 ? (
        <div>
          <h4 className="t-xs fw-b">세지 못한 값</h4>
          <ul className="cmd-facts">
            {uncounted.map((u) => (
              <li key={u.key}>
                {valueLabel(u.key)}: 세지 못함<span className="muted"> · {unavailableText(u.reason)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {limits.length > 0 ? <p className="t-xs muted">안전 한계: {limits.join(' · ')}</p> : null}
    </section>
  );
}
