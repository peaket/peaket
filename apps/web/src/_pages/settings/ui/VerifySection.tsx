// 계정 설정 ① 휴대폰 본인확인: 유효기간(1년)과 다시 본인확인(d5 §5.17 ①, ADR-0631).
import type { ReactNode } from 'react';
import { VERIFY_PURPOSE_TEXT, VerifyFlowProvider, VerifyTrigger, VerifyWaitingStatus } from '@/features/identity-verify';
import type { VerificationStatus } from '@/shared/lib/verification';
import { MISSING, type ProfileView } from '../model/profile';

const BUTTON_LABEL: Record<Exclude<VerificationStatus, 'valid'>, string> = {
  none: '지금 본인확인',
  expired: '다시 본인확인',
  soon: '다시 본인확인',
};

export function VerifySection({ className, profile, loading, unknown, onVerified, children }: {
  className: string;
  profile: ProfileView;
  loading: boolean;
  /** 프로필을 읽지 못했다 */
  unknown: boolean;
  /** 본인확인을 마쳤다: 프로필을 다시 읽는다 */
  onVerified?: (() => void) | undefined;
  /** 연계정보 이용 동의 줄 */
  children?: ReactNode;
}) {
  return (
    <section className={className} aria-labelledby="h-verify" aria-busy={loading || undefined}>
      <div className="section-title">
        <h2 id="h-verify">휴대폰 본인확인</h2>
        {loading || unknown ? null : <StatusBadge status={profile.verification} />}
      </div>
      <Body profile={profile} loading={loading} unknown={unknown} onVerified={onVerified} />
      {children}
    </section>
  );
}

function StatusBadge({ status }: { status: VerificationStatus }) {
  if (status === 'none') return null;
  if (status === 'expired') return <span className="badge badge-danger">기간 지남</span>;
  return (
    <span className="badge badge-success">
      <i className="ic ic-check" aria-hidden="true" />
      완료
    </span>
  );
}

function Body({ profile, loading, unknown, onVerified }: { profile: ProfileView; loading: boolean; unknown: boolean; onVerified: (() => void) | undefined }) {
  if (loading) {
    return (
      <p className="t-sm muted" role="status">
        본인확인 상태를 불러오는 중입니다
      </p>
    );
  }
  if (unknown) {
    return (
      <p className="t-sm muted" role="status">
        본인확인 상태를 확인하지 못했습니다
      </p>
    );
  }
  const { verification: status } = profile;
  return (
    <div className="col" style={{ gap: 12 }} data-verify-scope="">
      {status === 'none' ? null : <Dates profile={profile} />}
      {status === 'expired' ? <p className="t-sm tx-danger">유효기간이 지나 대기열에 들어갈 수 없습니다. 다시 본인확인해 주세요</p> : null}
      {status === 'soon' ? <p className="t-sm">유효기간이 곧 끝납니다. 예매 전에 미리 다시 본인확인해 주세요</p> : null}
      <p className="t-sm muted" id="vf-purpose-settings">
        {VERIFY_PURPOSE_TEXT.contact}
      </p>
      {status === 'valid' ? null : (
        <VerifyFlowProvider onSettled={(outcome) => (outcome === 'success' ? onVerified?.() : undefined)}>
          <VerifyTrigger className="btn btn-secondary self-start" describedBy="vf-purpose-settings">
            {BUTTON_LABEL[status]}
          </VerifyTrigger>
          <VerifyWaitingStatus />
        </VerifyFlowProvider>
      )}
    </div>
  );
}

function Dates({ profile }: { profile: ProfileView }) {
  return (
    <dl className="kv">
      <dt>처음 인증한 날</dt>
      <dd className="num">{profile.verifiedAt}</dd>
      {profile.verifiedUntil === MISSING ? null : (
        <>
          <dt>유효기간</dt>
          <dd className="num">{profile.verifiedUntil}까지</dd>
        </>
      )}
    </dl>
  );
}
