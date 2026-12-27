// SCR-028 초대 수락의 단계마다의 입력과 전송. 화면(ui/InvitePage.tsx)이 네 훅을 모두 부르고 단계 부품에 하나씩 넘긴다:
// 단계 부품 안에 두면 비밀번호·설정 키·복구 코드가 지워지는 때가 '전송에 성공한 때'에서 '부품이 사라지는 때'로 바뀐다(ASVS 14.3.3).
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { createPasskey, type CreationOptionsJson } from '@/features/admin-reauth/passkey-registration';
import { passwordIssue, setupKeyOf } from './invite';
import type { InviteFlow } from './use-invite-flow';

const ops = () => import('@peaket/api-client/endpoints/ops');

/** 등록 QR의 한 변(px). 그림을 만드는 크기와 그리는 크기가 같아야 흐려지지 않는다 */
export const ENROLLMENT_QR_PX = 164;

export type PasswordStep = ReturnType<typeof usePasswordStep>;

export function usePasswordStep({ invitee, busy, setError, run, goTo }: InviteFlow) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');

  return {
    password,
    setPassword,
    again,
    setAgain,
    submit: () => {
      if (busy || !invitee) return;
      const issue = passwordIssue(password, again);
      if (issue) {
        setError(issue);
        return;
      }
      void run(async () => {
        const { createOpsAuthInvitationPassword } = await ops();
        const next = ((await createOpsAuthInvitationPassword({ acceptanceStep: invitee.step, password })).data as { next?: unknown }).next;
        setPassword('');
        setAgain('');
        goTo(next);
      });
    },
  };
}

export type TotpStep = ReturnType<typeof useTotpStep>;

/** onRecoveryCodes: 확인 답에 한 번만 오는 복구 코드. 마지막 단계가 보인다 */
export function useTotpStep({ stage, invitee, busy, setError, run, goTo }: InviteFlow, onRecoveryCodes: (codes: string[]) => void) {
  const [enrollment, setEnrollment] = useState<{ key: string | null; qr: string | null } | null>(null);
  const [code, setCode] = useState('');

  const enroll = useCallback(
    (step: string) =>
      run(async () => {
        const { createOpsAuthInvitationTotpEnrollment } = await ops();
        const uri = String(((await createOpsAuthInvitationTotpEnrollment({ acceptanceStep: step })).data as { otpauthUri?: unknown }).otpauthUri ?? '');
        const qr = await QRCode.toDataURL(uri, { margin: 1, width: ENROLLMENT_QR_PX, errorCorrectionLevel: 'M' }).catch(() => null);
        setEnrollment({ key: setupKeyOf(uri), qr });
      }),
    [run],
  );
  const enrolling = useRef(false);
  useEffect(() => {
    if (stage !== 'TOTP' || !invitee || enrolling.current) return;
    enrolling.current = true;
    void enroll(invitee.step);
  }, [stage, invitee, enroll]);

  return {
    enrollment,
    code,
    setCode,
    enrollAgain: () => {
      if (invitee) void enroll(invitee.step);
    },
    submit: () => {
      if (busy || !invitee) return;
      const digits = code.replace(/\s/g, '');
      if (!/^\d{6}$/.test(digits)) {
        setError('인증 앱에 보이는 숫자 6자리를 넣어 주세요');
        return;
      }
      void run(async () => {
        const { createOpsAuthInvitationTotpConfirmation } = await ops();
        const d = (await createOpsAuthInvitationTotpConfirmation({ acceptanceStep: invitee.step, code: digits })).data as { recoveryCodes?: unknown; next?: unknown };
        onRecoveryCodes(Array.isArray(d.recoveryCodes) ? d.recoveryCodes.filter((x): x is string => typeof x === 'string') : []);
        setCode('');
        setEnrollment(null);
        goTo(d.next);
      });
    },
  };
}

export type PasskeyStep = ReturnType<typeof usePasskeyStep>;

export function usePasskeyStep({ invitee, busy, setError, run, show }: InviteFlow) {
  return {
    register: () => {
      if (busy || !invitee) return;
      void run(async () => {
        const { createOpsAuthInvitationPasskeyRegistration, createOpsAuthInvitationPasskey } = await ops();
        const r = (await createOpsAuthInvitationPasskeyRegistration({ acceptanceStep: invitee.step })).data as unknown as { registrationId: string; publicKey: CreationOptionsJson };
        const credential = await createPasskey(r.publicKey);
        await createOpsAuthInvitationPasskey({ acceptanceStep: invitee.step, registrationId: r.registrationId, credential } as never);
        show('COMPLETE');
      });
    },
    skip: () => {
      setError(null);
      show('COMPLETE');
    },
  };
}

export type CompleteStep = ReturnType<typeof useCompleteStep>;

export function useCompleteStep({ invitee, busy, setError, run, finish }: InviteFlow) {
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  return {
    codes,
    setCodes,
    saved,
    setSaved,
    submit: () => {
      if (busy || !invitee) return;
      if (!saved) {
        setError('복구 코드를 안전한 곳에 보관했는지 확인해 주세요');
        return;
      }
      void run(async () => {
        const { createOpsAuthInvitationCompletion } = await ops();
        await createOpsAuthInvitationCompletion({ acceptanceStep: invitee.step, recoveryCodesSaved: true });
        setCodes([]);
        finish();
      });
    },
  };
}
