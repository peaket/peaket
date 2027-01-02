// 자동 제어 배너(F-03-3 OPS-380, C-T31 ①, docs/features/control-tower.md §6의 6, d5 §7.2 '제어 입력 없음'·'버짓 50% 소진·10배 경보').
// 호스트 control 슬라이스(늘 여는 흐름 control 사건 본문)를 그린다. 입력 없음은 danger, 자동 증액 멈춤은 warning이고 그 밖에는 그리지 않는다(위 상태 바가 보인다).
import { Link } from 'react-router';
import type { LiveControl } from '@/shared/model/live-host';
import { controlInputLabel } from '../../model/control-text';
import { fmt, kst } from './frame';

export function ControlBanner({ control }: { control: LiveControl }) {
  if (control.kind === 'no-input') {
    const target = typeof control.targetNow === 'number' ? `목표를 ${fmt(control.targetNow)}명으로 유지합니다` : '목표를 그대로 유지합니다';
    const kinds = (control.inputStaleKinds ?? []).map(controlInputLabel);
    return (
      <div className="banner banner-danger" role="alert">
        <i className="ic ic-pulse" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">자동 제어 입력이 끊겼습니다 · {target}</span>
          {control.since ? `${kst(control.since)}부터 ` : ''}
          {kinds.length > 0 ? `${kinds.join('·')} 입력이 들어오지 않아 ` : ''}
          자동 조절과 허용 실패 소진에 따른 감축을 멈췄습니다. 목표를 늘리지도 줄이지도 않습니다. 운영 명령은 그대로 쓸 수 있습니다.
        </div>
        <div className="row" style={{ gap: 14, alignSelf: 'center' }}>
          <Link to="/commands" className="link-more">
            운영 명령
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }
  if (control.kind === 'raise-stopped') {
    const { from, to } = control.lastDecrease ?? {};
    const change = typeof from === 'number' && typeof to === 'number' ? `${fmt(from)}명 → ${fmt(to)}명` : null;
    const cut = change ? ` 동시 예매 인원 ${change}입니다.` : '';
    const isExposureCut = control.lastDecrease?.exposureReduction === true;
    return (
      <div className="banner banner-warning" role="status">
        <i className="ic ic-alert" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">자동 증액이 멈췄습니다. [동시 예매 인원] 명령으로 목표를 정하세요</span>
          {control.budgetHoldAt ? `${kst(control.budgetHoldAt)}에 허용 실패가 빨리 줄어 목표를 낮췄습니다.` : '허용 실패가 빨리 줄어 목표를 낮췄습니다.'}
          {cut} 운영자가 목표를 정할 때까지 자동 증액을 멈춥니다.
          {/* 결제사 쪽 원인이 함께 켜진 채 줄였을 때만(ADR-0126). 결제사를 고친 것으로 읽히지 않게 적는다 */}
          {isExposureCut ? (
            <span className="t-sm">
              결제사 쪽 문제로 결제 실패가 늘어, 결제 단계에 들어오는 사람을 줄였습니다{change ? `(${change})` : ''}. 결제사를 빠르게 하지는 않으며, 실패를 겪는 사람 수를 줄입니다.
            </span>
          ) : null}
        </div>
        <div className="row" style={{ gap: 14, alignSelf: 'center' }}>
          <Link to="/commands" className="link-more">
            동시 예매 인원 정하기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }
  return null;
}
