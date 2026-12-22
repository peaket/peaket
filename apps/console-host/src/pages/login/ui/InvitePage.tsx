// SCR-028 운영자·CS 초대 수락(/invite#token=, d5 §7.1 '초대 수락', openapi /v1/ops/auth/invitation-*, POL-020). 셸 없이 가운데 카드.
// 비밀번호 → 인증 앱 → 패스키 → 복구 코드 확인. 다음 단계는 서버의 next를 따르고, 마쳐도 세션은 생기지 않아 로그인 화면으로 보낸다.
// 초대·단계 토큰, 비밀번호, 설정 키, 복구 코드는 이 화면의 메모리에만 둔다(저장소·주소에 남기지 않는다, ASVS 14.3.3).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router';
import { createPasskey, type CreationOptionsJson } from '@/features/admin-reauth/passkey-registration';
import { ensureConsoleApi } from '@/shared/api';
import { copyText } from '@/shared/lib/clipboard';
import { useDocumentTitle } from '@/shared/lib/title';
import { INVITE_STEPS, inviteProblem, passwordIssue, setupKeyOf, stageOf, type InviteStage } from '../model/invite';
import { useLinkToken } from '../model/link-token';
import { AuthCard, AuthState, FieldError } from './AuthCard';

const ops = () => import('@peaket/api-client/endpoints/ops');

interface Invitee {
  step: string;
  emailMasked: string;
  role: string;
  passkeyRequired: boolean;
}
type View = { kind: 'opening' } | { kind: 'step'; stage: InviteStage } | { kind: 'done' } | { kind: 'ended'; text: string };

const NO_TOKEN = '초대 링크가 온전하지 않습니다. 메일의 링크를 그대로 다시 열어 주세요';

export function InvitePage() {
  const token = useLinkToken();
  const [view, setView] = useState<View>(token ? { kind: 'opening' } : { kind: 'ended', text: NO_TOKEN });
  const [invitee, setInvitee] = useState<Invitee | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [enrollment, setEnrollment] = useState<{ key: string | null; qr: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const opened = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useDocumentTitle('운영자 초대 수락');

  /** 요청 하나. 링크·단계가 끝났으면 끝 카드로, 아니면 그 자리에 글을 남긴다 */
  const run = useCallback(async (work: () => Promise<void>) => {
    if (!ensureConsoleApi()) {
      setError('관제 API 주소가 설정되지 않았습니다');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      const p = inviteProblem(e);
      if (p.ended) setView({ kind: 'ended', text: p.text });
      else setError(p.text);
    } finally {
      setBusy(false);
    }
  }, []);

  const goTo = (next: unknown) => {
    const stage = stageOf(next);
    if (!stage) throw Object.assign(new Error('unexpected'), { status: 409 });
    setView({ kind: 'step', stage });
  };

  const open = useCallback(
    () =>
      run(async () => {
        const { createOpsAuthInvitationAcceptance } = await ops();
        const d = (await createOpsAuthInvitationAcceptance({ invitationToken: token ?? '' })).data as unknown as Record<string, unknown>;
        setInvitee({ step: String(d.acceptanceStep ?? ''), emailMasked: String(d.emailMasked ?? ''), role: String(d.role ?? ''), passkeyRequired: d.passkeyRequired !== false });
        goTo(d.next);
      }),
    [run, token],
  );

  useEffect(() => {
    if (!token || opened.current) return;
    opened.current = true;
    void open();
  }, [token, open]);

  const stage = view.kind === 'step' ? view.stage : null;
  // 단계가 바뀌면 새 단계의 제목으로 초점을 옮긴다(화면 낭독기가 바뀐 것을 안다)
  useEffect(() => {
    if (!stage) return;
    heading.current?.focus();
    setCopied(false);
  }, [stage]);

  const enroll = useCallback(
    (step: string) =>
      run(async () => {
        const { createOpsAuthInvitationTotpEnrollment } = await ops();
        const uri = String(((await createOpsAuthInvitationTotpEnrollment({ acceptanceStep: step })).data as { otpauthUri?: unknown }).otpauthUri ?? '');
        const qr = await QRCode.toDataURL(uri, { margin: 1, width: 164, errorCorrectionLevel: 'M' }).catch(() => null);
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

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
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
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !invitee) return;
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      setError('인증 앱에 보이는 숫자 6자리를 넣어 주세요');
      return;
    }
    void run(async () => {
      const { createOpsAuthInvitationTotpConfirmation } = await ops();
      const d = (await createOpsAuthInvitationTotpConfirmation({ acceptanceStep: invitee.step, code: code.replace(/\s/g, '') })).data as { recoveryCodes?: unknown; next?: unknown };
      setCodes(Array.isArray(d.recoveryCodes) ? d.recoveryCodes.filter((x): x is string => typeof x === 'string') : []);
      setCode('');
      setEnrollment(null);
      goTo(d.next);
    });
  };

  const registerPasskey = () => {
    if (busy || !invitee) return;
    void run(async () => {
      const { createOpsAuthInvitationPasskeyRegistration, createOpsAuthInvitationPasskey } = await ops();
      const r = (await createOpsAuthInvitationPasskeyRegistration({ acceptanceStep: invitee.step })).data as unknown as { registrationId: string; publicKey: CreationOptionsJson };
      const credential = await createPasskey(r.publicKey);
      await createOpsAuthInvitationPasskey({ acceptanceStep: invitee.step, registrationId: r.registrationId, credential } as never);
      setView({ kind: 'step', stage: 'COMPLETE' });
    });
  };

  const complete = () => {
    if (busy || !invitee) return;
    if (!saved) {
      setError('복구 코드를 안전한 곳에 보관했는지 확인해 주세요');
      return;
    }
    void run(async () => {
      const { createOpsAuthInvitationCompletion } = await ops();
      await createOpsAuthInvitationCompletion({ acceptanceStep: invitee.step, recoveryCodesSaved: true });
      setCodes([]);
      setView({ kind: 'done' });
    });
  };

  if (view.kind === 'done') {
    return (
      <AuthCard titleId="iv-t">
        <AuthState id="iv-t" tone="success" icon="ic-check" title="계정을 활성화했습니다" text="방금 정한 비밀번호와 인증 앱 코드로 로그인해 주세요" />
        <Link className="btn btn-primary btn-lg btn-block" to="/login">
          로그인
        </Link>
      </AuthCard>
    );
  }
  if (view.kind === 'ended') {
    return (
      <AuthCard titleId="iv-t" alert>
        <AuthState id="iv-t" tone="danger" icon="ic-lock" title="초대를 이어 갈 수 없습니다" text={view.text} />
        <Link className="btn btn-secondary btn-lg btn-block" to="/login">
          로그인 화면으로
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard titleId="iv-t" maxWidth={480}>
      <div className="col" style={{ gap: 6 }}>
        <h1 className="t-xl" id="iv-t">
          운영자 초대 수락
        </h1>
        <p className="t-sm muted">
          {invitee ? `${invitee.emailMasked} 계정의 관제 콘솔 초대입니다(역할 ${invitee.role}). ` : ''}초대 링크는 24시간 동안 한 번 쓸 수 있습니다.
        </p>
      </div>

      {view.kind === 'opening' ? (
        <>
          {error ? <FieldError id="iv-e" text={error} /> : <p className="t-sm muted" role="status">초대를 확인하고 있습니다…</p>}
          {error ? (
            <button className="btn btn-secondary btn-lg btn-block" type="button" disabled={busy} onClick={() => void open()}>
              다시 시도
            </button>
          ) : null}
        </>
      ) : null}

      {stage ? <Steps current={stage} /> : null}

      {stage === 'PASSWORD' ? (
        <form className="col" style={{ gap: 16 }} onSubmit={submitPassword}>
          <h2 className="t-lg" ref={heading} tabIndex={-1}>
            비밀번호 만들기
          </h2>
          <div className="field">
            <label className="label" htmlFor="iv-pw">
              새 비밀번호
            </label>
            <input className="input" id="iv-pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'iv-e iv-pw-h' : 'iv-pw-h'} />
            <span className="hint" id="iv-pw-h">
              15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.
            </span>
          </div>
          <div className="field">
            <label className="label" htmlFor="iv-pw2">
              새 비밀번호 다시 입력
            </label>
            <input className="input" id="iv-pw2" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </div>
          <FieldError id="iv-e" text={error} />
          <Submit busy={busy}>비밀번호 정하기</Submit>
        </form>
      ) : null}

      {stage === 'TOTP' ? (
        <form className="col" style={{ gap: 16 }} onSubmit={submitCode}>
          <div className="col" style={{ gap: 6 }}>
            <h2 className="t-lg" ref={heading} tabIndex={-1}>
              인증 앱 등록
            </h2>
            <p className="t-sm muted">휴대폰의 인증 앱으로 QR을 찍습니다. 인증 앱이 이 기기에 있으면 설정 키를 복사해 붙여 넣습니다.</p>
          </div>
          {enrollment ? (
            <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
              {enrollment.qr ? <img src={enrollment.qr} width={164} height={164} alt="인증 앱 등록 QR. 설정 키와 같은 내용입니다" style={{ background: '#fff', borderRadius: 8 }} /> : null}
              {enrollment.key ? (
                <div className="col grow" style={{ gap: 8, minWidth: 180 }}>
                  <p className="label">설정 키</p>
                  <p className="code" style={{ padding: '8px 10px', overflowWrap: 'anywhere' }}>{enrollment.key.match(/.{1,4}/g)?.join(' ')}</p>
                  <button className="btn btn-outline btn-sm btn-block" type="button" onClick={() => void copyText(enrollment.key!).then((ok) => setCopied(ok))}>
                    <i className="ic ic-copy" aria-hidden="true" />
                    {copied ? '복사했습니다' : '설정 키 복사'}
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="t-sm muted" role="status">{busy ? '등록 정보를 만드는 중…' : '등록 정보를 받지 못했습니다.'}</p>
          )}
          {!enrollment && !busy && invitee ? (
            <button className="btn btn-secondary" type="button" onClick={() => void enroll(invitee.step)}>
              다시 받기
            </button>
          ) : null}
          <div className="banner banner-info">
            <i className="ic ic-info" aria-hidden="true" />
            <div className="banner-body">휴대폰으로 로그인해 승인할 예정이라면, 휴대폰을 잃을 때 인증 앱까지 함께 잃지 않도록 인증 앱은 다른 기기에 등록하기를 권합니다.</div>
          </div>
          <div className="field">
            <label className="label" htmlFor="iv-otp">
              인증 앱의 6자리 코드
            </label>
            <input className="otp-input" id="iv-otp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'iv-e' : undefined} />
          </div>
          <FieldError id="iv-e" text={error} />
          <Submit busy={busy || !enrollment}>인증 앱 등록하기</Submit>
        </form>
      ) : null}

      {stage === 'PASSKEY' && invitee ? (
        <section className="col" style={{ gap: 16 }}>
          <div className="col" style={{ gap: 6 }}>
            <h2 className="t-lg" ref={heading} tabIndex={-1}>
              패스키 등록
            </h2>
            <p className="t-sm muted">위험 명령과 승인을 할 때 한 번 더 확인하는 데 씁니다. 패스키는 인증 앱을 대신하지 않습니다.</p>
          </div>
          <div className="banner banner-info">
            <i className="ic ic-key" aria-hidden="true" />
            <div className="banner-body">
              {invitee.passkeyRequired ? '이 역할은 이 단계를 마쳐야 계정이 활성화됩니다.' : '이 역할은 패스키 없이도 계정을 켤 수 있습니다.'}
            </div>
          </div>
          <FieldError id="iv-e" text={error} />
          <button className="btn btn-primary btn-lg btn-block" type="button" disabled={busy} onClick={registerPasskey}>
            <i className="ic ic-key" aria-hidden="true" />
            {busy ? '패스키 창에서 확인해 주세요…' : '패스키 등록'}
          </button>
          {invitee.passkeyRequired ? null : (
            <button
              className="btn btn-text"
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                setView({ kind: 'step', stage: 'COMPLETE' });
              }}
            >
              나중에 등록
            </button>
          )}
        </section>
      ) : null}

      {stage === 'COMPLETE' ? (
        <section className="col" style={{ gap: 16 }}>
          <div className="col" style={{ gap: 6 }}>
            <h2 className="t-lg" ref={heading} tabIndex={-1}>
              복구 코드 확인
            </h2>
            <p className="t-sm muted">인증 앱을 쓸 수 없을 때 로그인하는 코드입니다. 코드마다 한 번만 쓸 수 있고, 이 화면을 떠나면 다시 볼 수 없습니다.</p>
          </div>
          {codes.length > 0 ? (
            <>
              <ul className="code" aria-label="복구 코드" style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '6px 16px', padding: 14, margin: 0, listStyle: 'none' }}>
                {codes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(codes.join('\n')).then((ok) => setCopied(ok))}>
                <i className="ic ic-copy" aria-hidden="true" />
                {copied ? '복사했습니다' : '복구 코드 모두 복사'}
              </button>
            </>
          ) : (
            <p className="t-sm" role="alert">복구 코드를 보지 못했다면 메일의 초대 링크를 다시 열어 처음부터 해 주세요.</p>
          )}
          <label className="check-row t-sm">
            <input className="cb" type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            복구 코드를 안전한 곳에 보관했습니다
          </label>
          <FieldError id="iv-e" text={error} />
          <button className="btn btn-primary btn-lg btn-block" type="button" disabled={busy} onClick={complete}>
            {busy ? '활성화하는 중…' : '계정 활성화하기'}
          </button>
        </section>
      ) : null}
    </AuthCard>
  );
}

function Submit({ busy, children }: { busy: boolean; children: string }) {
  return (
    <button className="btn btn-primary btn-lg btn-block" type="submit" aria-disabled={busy ? 'true' : undefined} disabled={busy}>
      {children}
    </button>
  );
}

function Steps({ current }: { current: InviteStage }) {
  const at = INVITE_STEPS.findIndex((s) => s.stage === current);
  return (
    <ol className="stepper" aria-label="초대 수락 단계" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 0, alignItems: 'start', listStyle: 'none', margin: 0, padding: 0 }}>
      {INVITE_STEPS.map((s, i) => (
        <li key={s.stage} className={`step${i < at ? ' is-done' : i === at ? ' is-current' : ''}`} aria-current={i === at ? 'step' : undefined} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, whiteSpace: 'normal' }}>
          <span className="row" style={{ gap: 6 }}>
            <span className="step-num">{i < at ? <i className="ic ic-check" aria-hidden="true" /> : i + 1}</span>
            {i < INVITE_STEPS.length - 1 ? <span className={`step-line${i < at ? ' is-done' : ''}`} style={{ marginRight: 6 }} /> : null}
          </span>
          <span>
            {s.label}
            {i < at ? <span className="sr-only">(완료)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
