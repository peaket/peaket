// SCR-020 ④ 초대 수락의 차례와 호출(/invite, d5 §6.1 ④). 실패 갈래와 문구는 invite-live.ts, 단계 모양은 ui/InviteSteps.tsx가 맡는다.
// 초대 토큰·단계 토큰·설정 키·복구 코드는 모두 여기 메모리에만 두고, 쓸 일이 끝나면 함께 지운다(ASVS v5.0.0-14.3.3).
import { useRef, useState } from 'react';
import { setupQrOf, type TotpSetup } from '@/features/totp-setup';
import { createPasskey } from '@/shared/api/passkey-registration';
import { inviteTransport } from '../api/invitation';
import {
  activationAnswerLost,
  beginInviteTotp,
  completeInvite,
  confirmInviteTotp,
  inviteEndOf,
  NO_LINK_END,
  registerInvitePasskey,
  startInvite,
  submitInvitePassword,
  type InviteEnd,
  type InviteFailed,
  type InviteFailure,
  type InviteStage,
  type Invitee,
} from './invite-live';
import { useInviteLink } from './use-invite-link';

export type InviteView = { kind: 'opening' } | { kind: 'step'; stage: InviteStage } | { kind: 'end'; end: InviteEnd } | { kind: 'done' };

export function useInviteAcceptance() {
  const [view, setView] = useState<InviteView>({ kind: 'opening' });
  const [invitee, setInvitee] = useState<Invitee | null>(null);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<InviteFailure | null>(null);

  const invitationToken = useRef<string | null>(null);
  // 다른 초대 링크를 열면 번호를 올려, 앞 초대에서 늦게 온 답을 버린다
  const attemptNo = useRef(0);
  const inFlight = useRef(false);
  const answerLost = useRef(false);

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
      () => startInvite(inviteTransport, token),
      (r) => {
        setInvitee(r.invitee);
        goTo(r.stage, r.invitee.acceptanceStep);
      },
    );
  }

  function loadSetup(acceptanceStep: string) {
    setSetup(null);
    void send(() => beginInviteTotp(inviteTransport, acceptanceStep, setupQrOf), setSetup);
  }

  useInviteLink({
    onToken: (token) => {
      invitationToken.current = token;
      open();
    },
    onNoLink: () => {
      invitationToken.current = null;
      attemptNo.current += 1;
      clearSecrets();
      setView({ kind: 'end', end: NO_LINK_END });
    },
  });

  const step = invitee?.acceptanceStep ?? '';
  return {
    view,
    invitee,
    setup,
    recoveryCodes,
    busy,
    failure,
    open,
    reloadSetup: () => loadSetup(step),
    submitPassword: (password: string) =>
      void send(
        () => submitInvitePassword(inviteTransport, step, password),
        (r) => goTo(r.stage, step),
      ),
    confirmTotp: (code: string) =>
      void send(
        () => confirmInviteTotp(inviteTransport, step, code),
        (r) => {
          setSetup(null);
          setRecoveryCodes(r.recoveryCodes);
          goTo(r.stage, step);
        },
      ),
    registerPasskey: () =>
      void send(
        () => registerInvitePasskey(inviteTransport, step, createPasskey),
        (r) => goTo(r.stage, step),
      ),
    skipPasskey: () => {
      setFailure(null);
      goTo('COMPLETE', step);
    },
    activate: () =>
      void send(
        async () => {
          const r = await completeInvite(inviteTransport, step, answerLost.current);
          if (r.kind === 'failed' && activationAnswerLost(r.failure)) answerLost.current = true;
          return r;
        },
        () => {
          invitationToken.current = null;
          clearSecrets();
          setView({ kind: 'done' });
        },
      ),
  };
}
