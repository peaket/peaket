// 감사 체인·공개 앵커 띠(SCR-031, d5 §7.4). 부르는 쪽이 만든 ChainView만 그린다.
import type { ChainView } from '../../model/audit';

const LOOK: Record<ChainView['kind'], { banner: string; badge: string; label: string }> = {
  empty: { banner: 'banner-info', badge: 'badge', label: '기록 없음' },
  verified: { banner: 'banner-info', badge: 'badge badge-success', label: '감사 체인 검증됨' },
  unverified: { banner: 'banner-warning', badge: 'badge badge-warning', label: '검증 결과 모름' },
  pending: { banner: 'banner-info', badge: 'badge badge-warning', label: '게시 대기' },
  late: { banner: 'banner-warning', badge: 'badge badge-warning', label: '게시 지연' },
  broken: { banner: 'banner-danger', badge: 'badge badge-danger', label: '체인 변조' },
};

export function ChainBanner({ chain }: { chain: ChainView }) {
  const { banner, badge, label } = LOOK[chain.kind];
  return (
    <div className={`banner ${banner}`} role={chain.kind === 'broken' || chain.kind === 'late' ? 'alert' : 'status'}>
      <i className={`ic ${chain.kind === 'verified' ? 'ic-shield' : 'ic-alert'}`} aria-hidden="true" />
      <div className="banner-body">
        <span className={badge}>{label}</span> {chain.message}
      </div>
    </div>
  );
}
