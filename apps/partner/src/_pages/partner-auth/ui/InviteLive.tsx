'use client';
// SCR-020 ④ 파트너 초대 수락의 실제 판(/invite#token=, openapi /v1/partner/auth/invitation-*).
// 차례와 호출은 여기서, 실패 갈래와 문구는 model/invite-live.ts에서, 단계 모양은 InviteSteps.tsx에서 맡는다.
// 로그인 화면으로는 보통 <a>로 문서를 새로 연다. 로그인 화면만 사람 확인의 외부 출처를 여는 CSP를 받는다(ADR-0519 결정 4, ADR-0455).
// 초대 토큰·단계 토큰·설정 키·복구 코드는 이 부품의 메모리에만 두고, 쓸 일이 끝나면 지운다(ASVS v5.0.0-14.3.3).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPasskey } from '@/shared/api/passkey-registration';
import {
  beginPartnerInvitationPasskey,
  beginPartnerInvitationTotp,
  completePartnerInvitation,
  confirmPartnerInvitationTotp,
  finishPartnerInvitationPasskey,
  setPartnerInvitationPassword,
  startPartnerInvitation,
} from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import {
  activationAnswerLost,
  beginInviteTotp,
  completeInvite,
  confirmInviteTotp,
  inviteEndOf,
  inviteFailureText,
  inviteStepNumber,
  NO_LINK_END,
  registerInvitePasskey,
  startInvite,
  submitInvitePassword,
  type InviteEnd,
  type InviteFailed,
  type InviteFailure,
  type InviteStage,
  type InviteTransport,
  type Invitee,
  type TotpSetup,
} from '../model/invite-live';
import { forgetInviteLinkInRouter, takeInviteLink } from '../model/invite-token';
import { setupQrOf } from '../model/setup-qr';
import { ResultBlock } from './AuthFrame';
import { InviteStepper } from './InviteStepper';
import { PasskeyStep, PasswordStep, RecoveryCodesStep, StepError, TotpStep } from './InviteSteps';

const transport: InviteTransport = {
  start: startPartnerInvitation,
  setPassword: setPartnerInvitationPassword,
  beginTotp: beginPartnerInvitationTotp,
  confirmTotp: confirmPartnerInvitationTotp,
  beginPasskey: beginPartnerInvitationPasskey,
  finishPasskey: finishPartnerInvitationPasskey,
  complete: completePartnerInvitation,
};

type View = { kind: 'opening' } | { kind: 'step'; stage: InviteStage } | { kind: 'end'; end: InviteEnd } | { kind: 'done' };

export function InviteLive() {
  const [view, setView] = useState<View>({ kind: 'opening' });
  const [invitee, setInvitee] = useState<Invitee | null>(null);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<InviteFailure | null>(null);

  const invitationToken = useRef<string | null>(null);
  // StrictMode는 효과를 두 번 돌린다. 주소는 처음 한 번만 읽고 초대도 한 번만 시작한다
  const linkRead = useRef(false);
  // 다른 초대 링크를 열면 번호를 올려, 앞 초대에서 늦게 온 답을 버린다
  const attemptNo = useRef(0);
  const inFlight = useRef(false);
  const answerLost = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  function clearSecrets() {
    setInvitee(null);
    setSetup(null);
    setRecoveryCodes([]);
    answerLost.current = false;
  }

  function showFailure(f: InviteFailure) {
    const end = inviteEndOf(f);
    if (end) {
      clearSecrets();
      if (!end.canRestart) invitationToken.current = null;
      setView({ kind: 'end', end });
      return;
    }
    if (f.kind === 'passkey-required') setView({ kind: 'step', stage: 'PASSKEY' });
    setFailure(f);
  }

  /** 요청 하나. 같은 틱에 두 번 눌러도 하나만 나가고, 실패는 그 단계의 글이나 끝 화면이 된다 */
  async function send<T extends { kind: string }>(work: () => Promise<T | InviteFailed>, onDone: (r: Exclude<T, InviteFailed>) => void) {
    if (inFlight.current) return;
    const mine = attemptNo.current;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    const r = await work();
    if (mine !== attemptNo.current) return;
    inFlight.current = false;
    setBusy(false);
    if (r.kind === 'failed') showFailure((r as InviteFailed).failure);
    else onDone(r as Exclude<T, InviteFailed>);
  }

  function goTo(stage: InviteStage, acceptanceStep: string) {
    setView({ kind: 'step', stage });
    if (stage === 'TOTP') loadSetup(acceptanceStep);
  }

  /** 초대를 처음부터 시작한다(처음 열 때, 다시 시도, 처음부터 다시 하기) */
  function open() {
    const token = invitationToken.current;
    if (token === null) return;
    attemptNo.current += 1;
    inFlight.current = false;
    clearSecrets();
    setView({ kind: 'opening' });
    void send(
      () => startInvite(transport, token),
      (r) => {
        setInvitee(r.invitee);
        goTo(r.stage, r.invitee.acceptanceStep);
      },
    );
  }

  function loadSetup(acceptanceStep: string) {
    setSetup(null);
    void send(() => beginInviteTotp(transport, acceptanceStep, setupQrOf), setSetup);
  }

  useEffect(() => {
    const showNoLink = () => {
      invitationToken.current = null;
      attemptNo.current += 1;
      clearSecrets();
      setView({ kind: 'end', end: NO_LINK_END });
    };
    const read = (whenNone: () => void) => {
      const link = takeInviteLink(window);
      if (link.kind === 'none') whenNone();
      else if (link.kind === 'broken') showNoLink();
      else {
        invitationToken.current = link.token;
        open();
      }
    };
    if (!linkRead.current) {
      linkRead.current = true;
      read(showNoLink);
    }
    const settleAddress = () => setTimeout(() => forgetInviteLinkInRouter(window), 0);
    let timer = settleAddress();
    // 이 화면이 열린 탭에 초대 링크를 붙여 넣으면 조각만 바뀌어 화면이 다시 열리지 않는다. 그때도 읽고 지운다
    const onHashChange = () => {
      read(() => {});
      clearTimeout(timer);
      timer = settleAddress();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hashchange', onHashChange);
    };
    // 처음 그린 뒤 한 번만 건다. 안에서 부르는 함수는 ref와 setState만 쓴다
  }, []);

  const place = view.kind === 'step' ? view.stage : view.kind;
  useEffect(() => {
    // 단계나 끝 화면으로 바뀌면 새 제목으로 초점을 옮긴다. 누른 버튼이 사라져 초점을 잃지 않게 한다
    if (place !== 'opening') heading.current?.focus();
  }, [place]);

  if (view.kind === 'done') {
    return (
      <EndCard headingRef={heading}>
        <ResultBlock tone="success" icon="ic-check-circle" title="계정을 활성화했습니다" body="방금 만든 비밀번호와 인증 앱 코드로 로그인해 주세요" role="status" />
        <a className="btn btn-primary btn-lg btn-block" href={routes.login()}>
          로그인
        </a>
      </EndCard>
    );
  }

  if (view.kind === 'end') {
    const { title, body, canRestart } = view.end;
    return (
      <EndCard headingRef={heading}>
        <ResultBlock tone="neutral" icon="ic-mail" title={title} body={body} mutedBody />
        {canRestart ? (
          <button className="btn btn-primary btn-lg btn-block" type="button" onClick={open}>
            처음부터 다시 하기
          </button>
        ) : null}
        <a className="btn btn-outline btn-lg btn-block" href={routes.login()}>
          로그인 화면으로 돌아가기
        </a>
      </EndCard>
    );
  }

  const stage = view.kind === 'step' ? view.stage : null;
  const error = failure ? inviteFailureText(failure, stage) : null;
  const step = invitee?.acceptanceStep ?? '';
  const common = { headingRef: heading, busy, error };

  return (
    <>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl" id="iv-title">
          파트너 초대 수락
        </h1>
        <p className="t-sm muted">{invitee?.promoterName ? `${invitee.promoterName}의 ` : ''}파트너 콘솔 초대입니다. 초대 링크는 24시간 동안 한 번 쓸 수 있습니다.</p>
        {invitee ? (
          <p className="t-sm">
            초대받은 계정 <span className="fw-b">{invitee.emailMasked}</span>
            {invitee.roleLabel ? ` · ${invitee.roleLabel}` : ''}
          </p>
        ) : null}
      </div>

      {stage ? <InviteStepper current={inviteStepNumber(stage)} /> : null}

      {stage === null ? (
        error && !busy ? (
          <div className="col" style={{ gap: 16 }}>
            <StepError id="iv-open-e">{error}</StepError>
            <button className="btn btn-primary btn-lg btn-block" type="button" onClick={open}>
              다시 시도
            </button>
          </div>
        ) : (
          <p className="t-sm muted" role="status">
            초대를 확인하고 있습니다
          </p>
        )
      ) : null}

      {stage === 'PASSWORD' ? (
        <PasswordStep
          {...common}
          rejected={failure?.kind === 'password'}
          onSubmit={(password) =>
            void send(
              () => submitInvitePassword(transport, step, password),
              (r) => goTo(r.stage, step),
            )
          }
        />
      ) : null}

      {stage === 'TOTP' ? (
        <TotpStep
          {...common}
          setup={setup}
          onReload={() => loadSetup(step)}
          onSubmit={(code) =>
            void send(
              () => confirmInviteTotp(transport, step, code),
              (r) => {
                setSetup(null);
                setRecoveryCodes(r.recoveryCodes);
                goTo(r.stage, step);
              },
            )
          }
        />
      ) : null}

      {stage === 'PASSKEY' && invitee ? (
        <PasskeyStep
          {...common}
          required={invitee.passkeyRequired}
          onRegister={() =>
            void send(
              () => registerInvitePasskey(transport, step, createPasskey),
              (r) => goTo(r.stage, step),
            )
          }
          onSkip={() => {
            setFailure(null);
            goTo('COMPLETE', step);
          }}
        />
      ) : null}

      {stage === 'COMPLETE' ? (
        <RecoveryCodesStep
          {...common}
          codes={recoveryCodes}
          onComplete={() =>
            void send(
              async () => {
                const r = await completeInvite(transport, step, answerLost.current);
                if (r.kind === 'failed' && activationAnswerLost(r.failure)) answerLost.current = true;
                return r;
              },
              () => {
                invitationToken.current = null;
                clearSecrets();
                setView({ kind: 'done' });
              },
            )
          }
        />
      ) : null}
    </>
  );
}

function EndCard({ headingRef, children }: { headingRef: React.Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 20 }}>
      <h1 className="t-xl" id="iv-title" ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
        파트너 초대 수락
      </h1>
      {children}
    </div>
  );
}
