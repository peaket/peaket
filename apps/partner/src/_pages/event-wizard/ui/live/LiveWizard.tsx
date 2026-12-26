'use client';
// SCR-021 새 공연 등록의 실제 위저드(/events/new, ADR-0245). ?state=가 있으면 퍼블리싱 화면을 그리고 이 부품은 쓰지 않는다.
// 입력과 고른 이미지는 이 브라우저에 계정별로 자동 저장하고(ADR-0607), 4단계 끝에서 POST /v1/partner/productions 한 번으로 등록한다.
// 이미지는 등록이 성공한 바로 뒤에 포스터부터 한 장씩 올린다(올리기 코드는 그때 늦게 싣는다, ADR-0257 결정 4).
// 공연 시작이나 러닝타임이 바뀌면 손대지 않은 종료 예정·입장 시작이 따라간다(ADR-0507 결정 2).
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountSaveNotice, accountSaveText, autosaveText, useAccountSave, useAutosave, useDraftOwner, useNewDraft, type AccountSaveInput, type DraftSession } from '@/features/partner-draft';
import { routes } from '@/shared/config/routes';
import { usePostcodeDocument } from '@/shared/lib/postcode-document';
import { clearFieldErrors, emptyDraft, packDraft, problemToErrors, unpackDraft, validateStep, type FieldError, type InputStep, type WizardDraft } from '../../model/form';
import { canRetry, imageErrors } from '../../model/images';
import { followRoundTimes, type TimeBasis } from '../../model/round-times';
import { loadSeatmapRegistration } from '@/widgets/seatmap-editor';
import type { WizardStep } from '../../model/view';
import { WizardStepper } from '../parts/WizardStepper';
import { ErrorSummary } from './fields';
import { LiveStepBasic } from './LiveStepBasic';
import { LiveStepPolicy } from './LiveStepPolicy';
import { LiveStepRounds } from './LiveStepRounds';
import { DonePanel } from './DonePanel';
import { AccountDraftChoice, DraftUnavailable } from './AccountDraftChoice';
import { fileState } from './image-files';
import { useDraftImages } from './use-draft-images';
import { WizardBar } from './WizardBar';
import { StepSeatmapDraft } from './StepSeatmapDraft';
import { DraftChooser } from './DraftChooser';
import { useRegistration } from './use-registration';

type LiveStep = 1 | 2 | 3 | 4;

/** 글은 작아서 멈추면 바로 쓴다. 주기마다 쓰는 것은 useAutosave가 맡는다 */
const TYPING_PAUSE_MS = 1000;

/** 하단 고정 막대에 가려질 수 있는 조작 요소. 묶음 상자(tabIndex=-1)는 빠진다 */
const CONTROLS = 'input, select, textarea, button, a[href], [contenteditable]';

/**
 * 키보드로 옮기거나 글을 적으려고 초점을 받은 조작 요소가 막대에 가리면 보이는 데까지만 스크롤한다(WCAG 2.4.11).
 * 마우스로 누르는 버튼은 이미 보이므로 스크롤하지 않는다. 누르는 사이 화면이 움직이면 누르기가 먹지 않는다
 * (Safari는 버튼을 눌러도 버튼이 아니라 바깥 묶음 상자에 초점을 준다)
 */
function keepAboveBar(target: Element) {
  if (target.matches(CONTROLS) && target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest' });
}

const isUnauthorized = (e: unknown) => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 401;

function errorsFromFailure(e: unknown, draft: WizardDraft): FieldError[] {
  const p = typeof e === 'object' && e !== null ? (e as { status?: unknown; type?: unknown; extensions?: unknown }) : {};
  return problemToErrors(
    {
      status: typeof p.status === 'number' ? p.status : 0,
      type: typeof p.type === 'string' ? p.type : 'network',
      extensions: typeof p.extensions === 'object' && p.extensions !== null ? (p.extensions as Record<string, unknown>) : {},
    },
    draft,
  );
}

const LAST_STEP: LiveStep = 4;
const isLiveStep = (n: number | undefined): n is LiveStep => n !== undefined && n >= 1 && n <= LAST_STEP;

/** 어느 초안을 열지 정한 뒤 입력 화면을 그린다. 초안이 바뀌면 화면을 새로 그린다. draftId는 이어서 할 계정 임시저장이다 */
export function LiveWizard({ draftId }: { draftId: string | null }) {
  usePostcodeDocument();
  const drafts = useNewDraft(useDraftOwner(), draftId);
  const { start, startOver } = drafts;
  const isOpen = start.status === 'ready';
  // 연 뒤에는 이 탭의 초안이 기준이다. 주소에 남겨 두면 '처음부터 다시' 뒤의 새로고침이 옛 초안을 연다
  useEffect(() => {
    if (isOpen && draftId !== null) window.history.replaceState(null, '', routes.eventNew());
  }, [isOpen, draftId]);

  switch (start.status) {
    case 'loading':
      return (
        <p className="t-sm muted max-md:hidden" role="status">
          작성하던 내용을 확인하는 중입니다
        </p>
      );
    case 'choosing':
      return <DraftChooser records={start.records} inUse={start.inUse} onResume={drafts.resume} onDiscard={drafts.discard} onNew={startOver} />;
    case 'comparing':
      return <AccountDraftChoice start={start} chooseLocal={drafts.chooseLocal} chooseAccount={drafts.chooseAccount} />;
    case 'missing':
      return <DraftUnavailable isMissing onRetry={startOver} onNew={startOver} />;
    case 'failed':
      return <DraftUnavailable isMissing={false} onRetry={() => drafts.openAccountDraft(start.draftId)} onNew={startOver} />;
    case 'ready':
      return <WizardForm key={start.turn} session={start.session} shouldSave={start.shouldSave} onStartOver={startOver} onOpenTheirs={() => drafts.openAccountDraft(start.session.draftId)} onSaveAsNew={drafts.saveAsNew} />;
  }
}

interface WizardFormProps {
  session: DraftSession;
  /** 열자마자 계정에 저장한다(새 초안으로 저장) */
  shouldSave: boolean;
  onStartOver: () => void;
  onOpenTheirs: () => void;
  onSaveAsNew: () => void;
}

function WizardForm({ session, shouldSave, onStartOver, onOpenTheirs, onSaveAsNew }: WizardFormProps) {
  const { autosave } = session;
  const [draft, setDraft] = useState<WizardDraft>(() => unpackDraft(session.content.wizard) ?? emptyDraft());
  /** 화면을 그리기 전에도 가장 새 입력을 읽는다(한 번에 여러 칸이 바뀔 때) */
  const latest = useRef(draft);
  const [step, setStep] = useState<LiveStep>(() => (isLiveStep(session.content.step) ? session.content.step : 1));
  const [errors, setErrors] = useState<FieldError[]>([]);
  const save = useAutosave(autosave);
  const [restored, setRestored] = useState(session.restoredFrom !== null);
  const [submitting, setSubmitting] = useState(false);
  const media = useDraftImages(session);
  const { save: account, state: accountState } = useAccountSave(session.draftId, autosave);
  const sending = useRef(false);
  /** 회차(key)마다 자동 값을 계산한 바탕 */
  const timeBases = useRef(new Map<string, TimeBasis>());

  useEffect(() => {
    const timer = setTimeout(() => void autosave.flush(), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft, autosave]);

  // 단계를 옮긴 뒤 초점: 오류가 있으면 요약으로, 없으면 단계 본문으로(화면 낭독기가 새 단계를 읽게 한다)
  const [focusTick, setFocusTick] = useState(0);
  const summary = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (focusTick === 0) return;
    const target = summary.current ?? body.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }, [focusTick]);

  const update = useCallback(
    (patch: Partial<WizardDraft>, field: string) => {
      const before = latest.current;
      const typed = { ...before, ...patch };
      const next = { ...typed, rounds: followRoundTimes(before, typed, timeBases.current) };
      latest.current = next;
      autosave.change({ wizard: packDraft(next) });
      setDraft(next);
      setRestored(false);
      // 함께 채운 칸의 오류도 지운다
      const filled = next.rounds.flatMap((r, i) => (r === typed.rounds[i] ? [] : [`rounds.${i}.endsAt`, `rounds.${i}.entryOpensAt`]));
      setErrors((es) => [field, ...filled].reduce(clearFieldErrors, es));
    },
    [autosave],
  );

  const errorOf = useCallback((field: string) => errors.find((e) => e.field === field)?.message, [errors]);

  const leaveForLogin = useCallback(() => {
    void autosave.flush().finally(() => window.location.assign(routes.login()));
  }, [autosave]);

  const onApiError = useCallback(
    (e: unknown) => {
      if (isUnauthorized(e)) leaveForLogin();
    },
    [leaveForLogin],
  );

  function show(next: LiveStep, errs: FieldError[]) {
    autosave.change({ step: next });
    void autosave.flush();
    setRestored(false);
    setErrors(errs);
    setStep(next);
    setFocusTick((t) => t + 1);
  }

  /** 1단계 이미지 줄의 오류(파일 없는 줄·화면 검사·대체 텍스트·장수)를 칸 오류 하나로 모은다 */
  function imageFieldErrors(): FieldError[] {
    const errs = imageErrors(draft.images, fileState(media.files, draft.images));
    if (errs.length === 0) return [];
    return [{ step: 1, field: 'images', message: errs.length === 1 ? errs[0]!.message : `이미지 ${errs.length}장을 확인해 주세요` }];
  }

  function goNext() {
    const errs = step === 3 ? [] : [...validateStep(draft, step as InputStep, Date.now()), ...(step === 1 ? imageFieldErrors() : [])];
    if (errs.length > 0) show(step, errs);
    else show((step + 1) as LiveStep, []);
  }

  const accountInput = (): AccountSaveInput => {
    const { title, images } = latest.current;
    const { registered } = autosave.value();
    return { title, images, fileOf: media.fileOf, ...(registered ? { productionId: registered.productionId } : {}) };
  };
  const { registration, register, saveSeatmap, uploadImages } = useRegistration(
    {
      draftId: session.draftId,
      autosave,
      sourceOf: media.sourceOf,
      // 계정에 저장한 적이 있을 때만 거기에도 적는다. 적지 못해도 등록은 이어 간다
      account: { sync: async () => (autosave.value().account ? account.save(accountInput()) : undefined), discard: () => account.discard() },
      onUnauthorized: leaveForLogin,
    },
    draft.images,
  );

  useEffect(() => {
    if (shouldSave) void account.save(accountInput());
    // 처음 열 때 한 번만 저장한다
  }, []);
  const mustLogin = accountState.status === 'failed' && accountState.isUnauthorized;
  useEffect(() => {
    if (mustLogin) leaveForLogin();
  }, [mustLogin, leaveForLogin]);

  /** 등록하면 바로 저장할 좌석맵의 오류. 만들지 않았으면 볼 것이 없다 */
  async function seatmapErrors(): Promise<FieldError[]> {
    const doc = autosave.value().seatmap?.doc;
    if (!doc || doc.order.length === 0) return [];
    const { seatmapProblems } = await loadSeatmapRegistration();
    return seatmapProblems(doc).map((message) => ({ step: 3, field: 'seatmap', message }));
  }

  async function submit() {
    if (sending.current) return;
    const now = Date.now();
    const errs = [...validateStep(draft, 1), ...imageFieldErrors(), ...validateStep(draft, 2, now), ...validateStep(draft, 4)];
    if (errs.length > 0) {
      const first = errs[0]!.step;
      show(first, errs.filter((e) => e.step === first));
      return;
    }
    sending.current = true;
    setSubmitting(true);
    setErrors([]);
    try {
      const seats = await seatmapErrors();
      if (seats.length > 0) return show(3, seats);
      await register(draft);
      setFocusTick((t) => t + 1);
    } catch (e) {
      if (isUnauthorized(e)) {
        leaveForLogin();
        return;
      }
      const failed = errorsFromFailure(e, draft);
      show(failed[0]!.step, failed);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  if (registration) {
    return (
      <div className="col max-md:hidden" style={{ gap: 20 }} ref={body} tabIndex={-1}>
        <DonePanel
          registration={registration}
          files={media.files}
          onAgain={onStartOver}
          onSaveSeatmap={() => void saveSeatmap()}
          onRetryImage={(key) => {
            const row = registration.rows.get(key);
            if (row && canRetry(row, Date.now())) void uploadImages([key]);
          }}
        />
      </div>
    );
  }

  const props = { draft, update, errorOf };

  return (
    <>
      <div className="col max-md:hidden" style={{ gap: 20 }}>
        <WizardStepper view={{ context: 'new', body: { kind: 'step', step: step as WizardStep } }} />
        {restored ? (
          <div className="banner banner-info" role="status" style={{ flexWrap: 'wrap' }}>
            <i className="ic ic-info" aria-hidden="true" />
            <div className="banner-body" style={{ flex: '1 1 300px' }}>
              이 브라우저에 자동 저장한 내용을 불러왔습니다
            </div>
            <button className="btn btn-outline btn-sm" type="button" onClick={onStartOver}>
              처음부터 다시
            </button>
          </div>
        ) : null}
        <AccountSaveNotice state={accountState} onOpenTheirs={onOpenTheirs} onOverwrite={() => void account.overwrite(accountInput())} onRecreate={() => void account.recreate(accountInput())} onSaveAsNew={onSaveAsNew} />
        <ErrorSummary
          errors={errors}
          refCallback={(el) => {
            summary.current = el;
          }}
        />
        {/* 하단 고정 막대에 초점 칸이 가리지 않게 여유를 둔다(WCAG 2.4.11). 등록 중에는 입력을 잠근다 */}
        <div ref={body} tabIndex={-1} className="[&_:is(input,select,textarea,button,a)]:scroll-mb-28 [&_[contenteditable]]:scroll-mb-28" style={{ outline: 'none' }} onFocusCapture={(e) => keepAboveBar(e.target)}>
          <fieldset disabled={submitting} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {step === 1 ? <LiveStepBasic {...props} onApiError={onApiError} media={{ files: media.files, attach: media.attachFiles, drop: media.dropFile }} /> : step === 2 ? <LiveStepRounds {...props} /> : step === 3 ? <StepSeatmapDraft autosave={autosave} error={errorOf('seatmap')} /> : <LiveStepPolicy {...props} />}
          </fieldset>
        </div>
      </div>

      <WizardBar
        isFirst={step === 1}
        isLast={step === LAST_STEP}
        isSubmitting={submitting}
        isSaving={accountState.status === 'saving'}
        autosaveText={autosaveText(save)}
        accountText={accountSaveText(accountState, autosave.value().account)}
        onPrevious={() => show((step - 1) as LiveStep, [])}
        onNext={goNext}
        onSave={() => void account.save(accountInput())}
        onSubmit={() => void submit()}
      />
    </>
  );
}
