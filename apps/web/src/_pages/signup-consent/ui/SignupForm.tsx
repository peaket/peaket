'use client';
// SCR-005 가입 마무리 폼(d5 §5.5, ADR-0203, BUILD_ORDER HOT-323). 한 열 폼(최대 560): ① 휴대폰 본인확인(필수, ADR-0631) → ② 만 14세 확인
// → ③ 필수 동의 → ④ 선택 동의(광고) → ⑤ 닉네임 → [가입 완료]. 휴대폰·태블릿은 [가입 완료]가 화면 아래 고정 띠, 데스크톱(lg)은 폼 맨 끝.
// - 동의는 모두 꺼진 채 시작한다(미리 켜 두지 않는다, d1 §3). 한꺼번에 켜는 '모두 동의'는 두지 않는다(ADR-0550).
// - 닉네임은 입력이 멈춘 뒤 300ms에 확인하고 앞 요청을 취소한다(POST /v1/identity/nickname-checks). 확정은 가입 마무리의 409다.
// - [가입 완료]: 본인확인을 마친 뒤 가입 마무리(POST /v1/identity/signup-completions) 뒤 돌아갈 주소로 간다.
// - [휴대폰 본인확인]: 연계정보 이용 동의를 받고 기관 창을 연다. 확인한 번호는 서버가 계정 연락처로 저장하므로 번호를 적는 칸이 없다.
//   마치지 않고 제출하면 오류 요약에 넣고, 서버의 403 identity-verification-required도 같은 오류로 보인다.
// - ( 만 14세 미만입니다 ›): 가입 취소(POST /v1/identity/signup-cancellations, 세션을 끝낸다) 뒤 CMP-046 안내.
// - 비로그인이면 로그인 화면으로, 이미 가입을 마쳤으면 돌아갈 주소로 간다. api-client는 늦게 가져온다.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ConsentCheckbox } from '@peaket/ds/ConsentCheckbox';
import { FormErrorSummary } from '@peaket/ds/FormErrorSummary';
import { PermissionDenied } from '@peaket/ds/PermissionDenied';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import { TextField } from '@peaket/ds/TextField';
import { MARKETING_NOTICE, MARKETING_USE_NOTICE, OptionalNotice, PHONE_NOTICE } from '@/entities/consent-notice';
import { refreshFanSession, useFanSession } from '@/entities/me';
import { SIGNUP_CI_CONSENT, VERIFY_PURPOSE_TEXT, VerifyFlowProvider, VerifyTrigger, VerifyWaitingStatus, type VerifyOutcome } from '@/features/identity-verify';
import { isUnauthorizedError, problemName } from '@/shared/api/refresh';
import { useStickyInset } from '@/shared/lib/sticky-inset';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { ERRORS, nicknameProblem, toSignupInput, validateSignup, VERIFY_FIELD_ID, type NickCheck, type SignupForm as Form } from '../model/signup';

const NICK_DEBOUNCE_MS = 300;
const FAILED = '가입을 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요';

async function loadApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return { ...identity, withFanRefresh: api.withFanRefresh };
}

function Chevron() {
  return <i className="ic ic-chevron-right" aria-hidden="true" />;
}

const EMPTY: Form = { age: false, terms: false, marketing: false, marketingUse: false, nickname: '', nick: 'idle' };

export function SignupForm({ next }: { next: string }) {
  const session = useFanSession();
  // 띠의 실제 높이를 아래 스크롤 여백으로(docs/frontend.md §5.11 '초점이 가려지지 않게', BAT-171 R171-2)
  const barRef = useStickyInset('bottom');
  const [f, setF] = useState<Form>(EMPTY);
  // 위쪽 요약은 다음 제출까지 그대로 둔다(칸을 고칠 때마다 요약이 바뀌면 첫 오류 칸으로 초점을 다시 옮긴다, HOT-323 새 맥락 리뷰 중간 1).
  // 고친 칸은 cleared에 넣어 그 칸 아래 오류만 걷는다
  const [errors, setErrors] = useState<{ fieldId: string; message: string }[]>([]);
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  // 보내는 중의 두 번째 보내기를 막는다(상태보다 먼저 바뀌는 지금 값)
  const busyRef = useRef(false);
  const [confirmUnder14, setConfirmUnder14] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [under14, setUnder14] = useState(false);
  const verified = session.status === 'member' && session.me.verified;
  const verifiedRef = useRef(verified);
  verifiedRef.current = verified;
  const formRef = useRef(f);
  formRef.current = f;
  /** 칸을 고치면 그 칸의 지난 제출 오류를 걷는다(지금 값의 상태, 예: 닉네임 확인 결과가 보이게) */
  const FIELD_OF: Partial<Record<keyof Form, string>> = { age: 'c-age', terms: 'c-terms', nickname: 'f-nick' };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    const id = FIELD_OF[k];
    if (id) setCleared((c) => (c.has(id) ? c : new Set(c).add(id)));
  };
  useEffect(() => {
    if (!verified) return;
    setCleared((c) => (c.has(VERIFY_FIELD_ID) ? c : new Set(c).add(VERIFY_FIELD_ID)));
  }, [verified]);

  // 이 화면에서 가입을 마쳤다: 그 뒤의 '이미 가입함' 이동은 하지 않는다(제출이 돌아갈 주소로 보낸다)
  const completedHere = useRef(false);
  // 비로그인은 로그인 화면으로, 처음 열 때 이미 가입을 마쳤으면 돌아갈 주소로(가입 취소 뒤에는 그대로 안내를 둔다)
  useEffect(() => {
    if (under14 || completedHere.current) return;
    if (session.status === 'guest') location.replace(loginHrefAfterRefresh(`${location.pathname}${location.search}`));
    else if (session.status === 'member' && session.me.signupCompleted) location.replace(next);
  }, [session, next, under14]);

  // ⑤ 닉네임 확인: 꼴이 맞을 때만, 멈춘 뒤 300ms, 앞 요청 취소
  useEffect(() => {
    const nickname = f.nickname;
    const setNick = (nick: NickCheck) => setF((x) => (x.nick === nick ? x : { ...x, nick }));
    // 입력하는 동안은 상태를 비우고, 멈춘 뒤 300ms에 꼴 문제를 보이거나 서버에 묻는다(키마다 '확인 중'·오류가 깜빡이지 않게)
    setNick('idle');
    if (nickname.trim() === '') return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const local = nicknameProblem(nickname);
      if (local === 'length' || local === 'chars') {
        setNick(local);
        return;
      }
      setNick('checking');
      void loadApi()
        .then(({ withFanRefresh, createIdentityNicknameCheck }) => withFanRefresh(() => createIdentityNicknameCheck({ nickname }, { signal: ctrl.signal })))
        .then((r) => {
          if (ctrl.signal.aborted) return;
          setNick(r.data.available ? 'ok' : r.data.reason === 'invalid' ? 'invalid' : 'taken');
        })
        .catch(() => {
          // 확인을 못 해도 막지 않는다(확정은 가입 마무리가 한다)
          if (!ctrl.signal.aborted) setNick('error');
        });
    }, NICK_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [f.nickname]);

  /** 입력 검사. 오류면 위쪽 요약을 다시 그려 첫 칸으로 초점을 옮긴다 */
  const check = useCallback((): boolean => {
    if (busyRef.current) return false;
    const e = validateSignup(formRef.current, verifiedRef.current);
    setErrors(e);
    setCleared(new Set());
    if (e.length > 0) setTries((n) => n + 1);
    return e.length === 0;
  }, []);

  /** 가입 마무리. 이미 마쳤으면 성공으로 본다(응답만 잃은 뒤 다시 보낸 경우) */
  const complete = useCallback(async (): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setFailed(null);
    setBusy(true);
    try {
      const { withFanRefresh, createIdentitySignupCompletion } = await loadApi();
      await withFanRefresh(() => createIdentitySignupCompletion(toSignupInput(formRef.current)));
      completedHere.current = true;
      void refreshFanSession();
      return true;
    } catch (e) {
      const name = problemName(e);
      if (name === 'signup-already-completed') {
        completedHere.current = true;
        return true;
      }
      // 만 14세 미만으로 정리 중인 계정: 로그인 화면이 아니라 이 화면의 안내를 보인다(d5 §5.5 '만 14세 미만', ADR-0235 결정 6)
      if (name === 'under-14') {
        setUnder14(true);
        return false;
      }
      if (isUnauthorizedError(e)) {
        location.assign(loginHrefAfterRefresh(`${location.pathname}${location.search}`));
        return false;
      }
      // 화면이 아는 상태가 낡았다(다른 탭에서 바뀌었거나 그 사이 유효기간이 지남): 다시 받고 본인확인 버튼으로 보낸다
      if (name === 'identity-verification-required') {
        void refreshFanSession();
        setErrors([{ fieldId: VERIFY_FIELD_ID, message: ERRORS.verify }]);
        setCleared(new Set());
        setTries((n) => n + 1);
        return false;
      }
      if (name === 'nickname-taken' || name === 'nickname-invalid') {
        const nick: NickCheck = name === 'nickname-taken' ? 'taken' : 'invalid';
        setF((x) => ({ ...x, nick }));
        setErrors([{ fieldId: 'f-nick', message: nick === 'taken' ? ERRORS.nickTaken : ERRORS.nickChars }]);
        setCleared(new Set());
        setTries((n) => n + 1);
        return false;
      }
      setFailed(FAILED);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busyRef.current || !check()) return;
    void complete().then((ok) => {
      if (ok) location.assign(next);
    });
  };

  /** 만 14세 미만이면 서버가 계정 정리를 시작한다. 결과 대화상자를 닫은 뒤에도 폼 대신 안내를 둔다 */
  const onVerifySettled = (outcome: VerifyOutcome) => {
    if (outcome === 'under14') setUnder14(true);
  };

  /** 확인 대화상자의 [가입 취소] 뒤. 401이면 세션이 이미 끝났다(앞 요청이 처리된 뒤 응답만 끊긴 경우 등): 안내를 보인다. 409면 이미 가입을 마쳤다 */
  const cancelUnder14 = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setConfirmUnder14(false);
    setFailed(null);
    setBusy(true);
    try {
      const { withFanRefresh, createIdentitySignupCancellation } = await loadApi();
      await withFanRefresh(() => createIdentitySignupCancellation({ reason: 'UNDER_14' }));
      setUnder14(true);
      void refreshFanSession();
    } catch (e) {
      if (isUnauthorizedError(e)) setUnder14(true);
      else if (problemName(e) === 'signup-already-completed') location.replace(next);
      else setFailed('처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (under14) {
    return (
      <PermissionDenied
        variant="inline"
        icon="ban"
        tone="danger"
        headingLevel={1}
        title="만 14세 미만은 가입할 수 없습니다"
        description="피켓은 법정대리인 동의 절차를 두지 않아 만 14세 미만은 가입할 수 없습니다. 계정을 만들지 않았고 소셜 로그인으로 받은 정보도 지웠습니다."
        style={{ padding: '88px 24px 40px' }}
        actions={
          <Link className="link-more" href="/">
            홈으로
            <Chevron />
          </Link>
        }
      />
    );
  }

  const nickBadge =
    f.nick === 'checking' ? (
      <span className="row" style={{ gap: 6 }}>
        <span className="spinner" aria-hidden="true" />
        <span className="badge">확인 중</span>
      </span>
    ) : f.nick === 'taken' ? (
      <span className="badge badge-danger">이미 사용 중</span>
    ) : f.nick === 'ok' ? (
      <span className="badge badge-success">사용 가능</span>
    ) : null;
  const err = (id: string) => (cleared.has(id) ? undefined : errors.find((e) => e.fieldId === id)?.message);
  const verifyError = err(VERIFY_FIELD_ID);
  const nickLive = f.nick === 'length' ? ERRORS.nickLength : f.nick === 'chars' || f.nick === 'invalid' ? ERRORS.nickChars : f.nick === 'taken' ? ERRORS.nickTaken : undefined;

  return (
    <VerifyFlowProvider
      loginHref={`/login?next=${encodeURIComponent(next)}`}
      ciConsent
      ciConsentCopy={SIGNUP_CI_CONSENT}
      onSettled={onVerifySettled}
    >
      <div className="px-4 pt-7 pb-10 md:px-6 md:pt-10 md:pb-12 lg:px-8 lg:pt-14 lg:pb-[72px]">
        <form className="col mx-auto w-full max-w-[560px] gap-7 md:gap-8" aria-labelledby="h-signup" id="signup-form" noValidate onSubmit={submit}>
          <h1 className="t-xl lg:text-[32px] lg:leading-[42px]" id="h-signup">
            피켓 가입을 마무리합니다
          </h1>

          {errors.length > 0 ? <FormErrorSummary key={tries} focusFirst errors={errors} /> : null}
          {failed ? (
            <div className="banner banner-danger" role="alert">
              <i className="ic ic-alert" aria-hidden="true" />
              <div className="banner-body">{failed}</div>
            </div>
          ) : null}

          {/* ① 휴대폰 본인확인(필수). 기관이 페이지 이동 방식이면 돌아올 때 적은 값이 비므로 맨 앞에 둔다(ADR-0631). 기관 창과 결과는 이 화면 위에서 연다(SCR-006) */}
          <section className="col" style={{ gap: 12 }} aria-labelledby="h-verify" data-verify-scope="">
            <h2 className="eyebrow" id="h-verify">
              휴대폰 본인확인 (필수)
            </h2>
            {verified ? (
              <p className="row t-md" style={{ gap: 8 }} role="status" tabIndex={-1} data-verify-return="">
                <i className="ic ic-check" aria-hidden="true" />
                휴대폰 본인확인을 마쳤습니다
              </p>
            ) : (
              <>
                <p className="t-sm" id="verify-why">
                  {VERIFY_PURPOSE_TEXT.contact}
                </p>
                <VerifyTrigger id={VERIFY_FIELD_ID} className="btn btn-secondary self-start" describedBy={verifyError ? 'verify-why verify-e' : 'verify-why'} disabled={busy}>
                  <i className="ic ic-phone" aria-hidden="true" />
                  휴대폰 본인확인
                </VerifyTrigger>
                {verifyError ? (
                  <span className="error-msg" id="verify-e">
                    <i className="ic ic-alert-circle" aria-hidden="true" />
                    {verifyError}
                  </span>
                ) : null}
                <VerifyWaitingStatus />
                <OptionalNotice items={PHONE_NOTICE} />
              </>
            )}
          </section>

          {/* ② 만 14세 확인. 미만이면 가입을 취소하고 안내(CMP-046)로 바꾼다 */}
          <div className="col" style={{ gap: 6 }}>
            <ConsentCheckbox
              id="c-age"
              label="만 14세 이상입니다"
              checked={f.age}
              onCheckedChange={(v) => set('age', v)}
              error={err('c-age')}
              hint="만 14세 미만은 가입할 수 없습니다. 휴대폰 본인확인 때 생년월일로 한 번 더 확인합니다"
            />
            <button className="link-more" type="button" aria-haspopup="dialog" onClick={() => setConfirmUnder14(true)} disabled={busy} style={{ marginLeft: 32, alignSelf: 'flex-start' }}>
              만 14세 미만입니다
              <Chevron />
            </button>
          </div>

          {/* ③ 이용약관 동의와, 가입에 필요한 개인정보 처리의 고지(동의를 받지 않는다, ADR-0550) */}
          <fieldset className="col" style={{ gap: 12 }}>
            <legend className="eyebrow" style={{ marginBottom: 12 }}>
              필수 동의
            </legend>
            <ConsentCheckbox
              id="c-terms"
              label="이용약관 동의"
              checked={f.terms}
              onCheckedChange={(v) => set('terms', v)}
              error={err('c-terms')}
              detailHref="/policy/terms"
              detailLabel="이용약관 보기"
            />
            <div className="col" style={{ gap: 8, paddingLeft: 32 }}>
              <p className="t-sm muted">
                가입과 예매에 필요한 개인정보(소셜 계정 식별자, 계정 이메일, 닉네임, 기기 식별값)는 계약을 이행하려고 처리하며, 따로 동의를 받지 않고 알려 드립니다. 탈퇴하면 지웁니다
              </p>
              <Link className="link-more" href="/policy/privacy">
                개인정보 처리방침
                <Chevron />
              </Link>
              <p className="t-sm muted">
                예매 때 파트너에게 제공하는 항목을 미리 알립니다{' '}
                <Link className="link-more" href="/policy/privacy" aria-label="예매 때 파트너에게 제공하는 항목 보기">
                  보기
                  <Chevron />
                </Link>
              </p>
            </div>
          </fieldset>

          {/* ④ 선택 동의 */}
          <fieldset className="col" style={{ gap: 12 }}>
            <legend className="eyebrow" style={{ marginBottom: 12 }}>
              선택 동의
            </legend>
            <p className="t-sm muted">고르지 않아도 가입할 수 있습니다</p>
            <ConsentCheckbox id="c-mkt" requirement="optional" label="광고성 정보 수신 동의: 피켓이 이메일과 웹 푸시로 보내는 공연·상품 소식" checked={f.marketing} onCheckedChange={(v) => set('marketing', v)} />
            <OptionalNotice items={MARKETING_NOTICE} />
            <ConsentCheckbox id="c-mkt-use" requirement="optional" label="개인정보의 홍보 이용 동의" checked={f.marketingUse} onCheckedChange={(v) => set('marketingUse', v)} />
            <OptionalNotice items={MARKETING_USE_NOTICE} />
          </fieldset>

          {/* ⑤ 닉네임: 멈춘 뒤 300ms에 중복 확인 */}
          <TextField
            id="f-nick"
            label="닉네임"
            requiredMark
            autoComplete="nickname"
            maxLength={40}
            value={f.nickname}
            onChange={(e) => set('nickname', e.target.value)}
            hint="2~12자, 이모지는 쓸 수 없습니다"
            error={err('f-nick') ?? nickLive}
            aria-describedby="f-nick-s"
            trailing={
              <span id="f-nick-s" role="status">
                {nickBadge}
              </span>
            }
          />

          <button className="btn btn-primary btn-lg btn-block hidden lg:flex" type="submit" disabled={busy} aria-busy={busy || undefined}>
            가입 완료
          </button>
        </form>
      </div>
      {/* 만 14세 미만 확인(되돌릴 수 없다: 계정 정리를 시작하고 로그인이 끝난다, 문구 [가정]) */}
      <WebShellModal
        open={confirmUnder14}
        onClose={() => setConfirmUnder14(false)}
        title="만 14세 미만이면 가입할 수 없습니다"
        icon={<i className="ic ic-alert-circle" aria-hidden="true" />}
        iconTone="danger"
        describedBy="u14-desc"
        actions={
          <>
            <button className={webModalButtonClass('danger')} type="button" onClick={() => void cancelUnder14()}>
              가입 취소
            </button>
            <button className={webModalButtonClass('ghost')} type="button" onClick={() => setConfirmUnder14(false)}>
              돌아가기
            </button>
          </>
        }
      >
        <p id="u14-desc">가입을 취소하면 소셜 로그인으로 받은 정보를 지우고 로그아웃합니다. 되돌릴 수 없습니다.</p>
      </WebShellModal>
      <div ref={barRef} className="bottom-bar sticky bottom-0 z-10 short-screen:static md:px-6 md:pt-3 md:pb-5 lg:hidden">
        <button className="btn btn-primary btn-lg btn-block md:mx-auto md:max-w-[560px]" type="submit" form="signup-form" disabled={busy} aria-busy={busy || undefined}>
          가입 완료
        </button>
      </div>
    </VerifyFlowProvider>
  );
}
