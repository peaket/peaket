'use client';
// 공연 정보 ③ 본인확인 줄(d5 §5.2 그림 ③, ADR-0202 결정 3, HOT-321). 팬 계정 요약(useFanSession)으로 고른다.
// - 유효한 본인확인: '본인확인 <완료>' + 유효기간과 번호 변경 링크. 30일 안에 끝나면 미리 다시 하도록 버튼을 함께 둔다(ADR-0631)
// - 본인확인 전이거나 유효기간이 지남(로그인한 팬): '본인확인이 필요합니다' + 목적 문구 + [ 휴대폰 본인확인 ](이 화면 위 기관 창, 결과는 대화상자, SCR-006)
// - 비로그인·모름: 목적 문구만(입장 버튼이 [[ 로그인하고 입장 ]]이다) · 받기 전: 뼈대
import Link from 'next/link';
import { useFanSession } from '@/entities/me';
import { VERIFY_EXPIRED, VERIFY_PURPOSE } from '../model/content';
import { VerifyButtonLazy } from './VerifyButtonLazy';
import { useRoundLoginHref } from './round-context';

export function VerifyStatusRow({ loginHref: given }: { loginHref: string }) {
  const loginHref = useRoundLoginHref(given);
  const s = useFanSession();
  if (s.status === 'loading') {
    return (
      <div className="col" style={{ gap: 8 }} aria-busy="true">
        <span className="sr-only">본인확인 상태를 불러오는 중</span>
        <span className="skel" style={{ height: 22, width: 140 }} />
        <span className="skel" style={{ height: 16, width: '90%' }} />
      </div>
    );
  }
  if (s.status === 'member' && s.me.verified) {
    const { status, until } = s.me.verification;
    return (
      // 본인확인을 마친 뒤 초점이 오는 자리(data-verify-return, 바뀐 버튼 대신)
      <div className="col" style={{ gap: 4 }} tabIndex={-1} data-verify-return>
        <div className="row" style={{ gap: 10 }}>
          <span className="t-sm fw-b">본인확인</span>
          <span className="badge badge-success">
            <i className="ic ic-check" aria-hidden="true" />
            완료
          </span>
        </div>
        {until ? (
          <p className="t-sm muted" id="vf-until">
            <span className="num">{until}</span>까지 유효합니다
          </p>
        ) : null}
        {status === 'soon' ? (
          <VerifyButtonLazy className="btn btn-outline btn-sm" describedBy="vf-until" loginHref={loginHref} style={{ alignSelf: 'flex-start' }}>
            미리 다시 본인확인
          </VerifyButtonLazy>
        ) : null}
        <p className="t-sm muted">
          예매 안내는 계정에 등록한 휴대폰 번호로 보냅니다. <Link href="/my/settings">번호 확인·변경</Link>
        </p>
      </div>
    );
  }
  if (s.status === 'member') {
    const isExpired = s.me.verification.status === 'expired';
    return (
      <div className="banner banner-warning">
        <i className="ic ic-alert" aria-hidden="true" />
        <div className="banner-body col" style={{ gap: 8 }}>
          <span className="banner-title">{isExpired ? '본인확인을 다시 해 주세요' : '본인확인이 필요합니다'}</span>
          <p id="vf-purpose">{isExpired ? VERIFY_EXPIRED : VERIFY_PURPOSE}</p>
          <VerifyButtonLazy className="btn btn-outline btn-sm" describedBy="vf-purpose" loginHref={loginHref} style={{ alignSelf: 'flex-start' }}>
            <i className="ic ic-phone" aria-hidden="true" />
            휴대폰 본인확인
          </VerifyButtonLazy>
        </div>
      </div>
    );
  }
  return <p className="t-sm muted">{VERIFY_PURPOSE}</p>;
}
