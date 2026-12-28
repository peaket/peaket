'use client';
// SCR-021 새 공연 등록의 실제 위저드(/events/new, ADR-0245). ?state=가 있으면 퍼블리싱 화면을 그리고 이 부품은 쓰지 않는다.
// 입력과 고른 이미지는 이 브라우저에 계정별로 자동 저장하고(ADR-0607), 4단계 끝에서 POST /v1/partner/productions 한 번으로 등록한다.
// 이미지는 등록이 성공한 바로 뒤에 포스터부터 한 장씩 올린다(올리기 코드는 그때 늦게 싣는다, ADR-0257 결정 4).
// 입력 값은 use-wizard-input, 단계와 오류는 use-wizard-steps, 등록과 그 뒤의 일은 use-registration이 갖는다. 여기서는 셋을 잇는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountSaveNotice, accountSaveText, autosaveText, useAccountSave, useAutosave, useDraftOwner, useNewDraft, type AccountSave, type AccountSaveInput, type DraftSession } from '@/features/partner-draft';
import { routes } from '@/shared/config/routes';
import { usePostcodeDocument } from '@/shared/lib/postcode-document';
import { problemToErrors, validateStep, type FieldError, type WizardDraft } from '../../model/form';
import { canRetry, imageErrors } from '../../model/images';
import { useWizardInput } from '../../model/use-wizard-input';
import { LAST_STEP, useWizardSteps, type LiveStep } from '../../model/use-wizard-steps';
import type { EditorDoc } from '@/entities/seatmap';
import { loadSeatmapRegistration } from '@/widgets/seatmap-editor';
import { WizardStepper } from '../parts/WizardStepper';
import { ErrorSummary, type StepProps } from './fields';
import { LiveStepBasic, type ImageMedia } from './LiveStepBasic';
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

/** 보내는 중인 [임시저장]이 끝날 때까지 기다린다 */
const savingEnds = (account: AccountSave) =>
  new Promise<void>((resolve) => {
    if (account.getState().status !== 'saving') return resolve();
    const stop = account.subscribe(() => {
      if (account.getState().status === 'saving') return;
      stop();
      resolve();
    });
  });

const isUnauthorized = (e: unknown) => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 401;

/** 좌석맵 탓이면 3단계, 아니면 답이 짚는 칸의 오류 */
async function errorsFromFailure(e: unknown, draft: WizardDraft, seatmap: EditorDoc | undefined): Promise<FieldError[]> {
  const p = typeof e === 'object' && e !== null ? (e as { status?: unknown; type?: unknown; extensions?: unknown }) : {};
  const failure = {
    status: typeof p.status === 'number' ? p.status : 0,
    type: typeof p.type === 'string' ? p.type : 'network',
    extensions: typeof p.extensions === 'object' && p.extensions !== null ? (p.extensions as Record<string, unknown>) : {},
  };
  const refusal = seatmap ? await loadSeatmapRegistration().then((m) => m.seatmapRefusal(failure, seatmap)) : null;
  return refusal ? [{ step: 3, field: 'seatmap', message: refusal }] : problemToErrors(failure, draft);
}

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
  const [restored, setRestored] = useState(session.restoredFrom !== null);
  const steps = useWizardSteps(autosave, session.content.step);
  const { step, errors, clearErrorsOf } = steps;
  const onChanged = useCallback(
    (fields: readonly string[]) => {
      setRestored(false);
      clearErrorsOf(fields);
    },
    [clearErrorsOf],
  );
  const { draft, latest, update } = useWizardInput(session, onChanged);
  const save = useAutosave(autosave);
  const [submitting, setSubmitting] = useState(false);
  const media = useDraftImages(session);
  const { save: account, state: accountState } = useAccountSave(session.draftId, autosave);
  const sending = useRef(false);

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
    setRestored(false);
    steps.show(next, errs);
  }

  /** 1단계 이미지 줄의 오류(파일 없는 줄·화면 검사·대체 텍스트·장수)를 칸 오류 하나로 모은다 */
  function imageFieldErrors(): FieldError[] {
    const errs = imageErrors(draft.images, fileState(media.files, draft.images));
    if (errs.length === 0) return [];
    return [{ step: 1, field: 'images', message: errs.length === 1 ? errs[0]!.message : `이미지 ${errs.length}장을 확인해 주세요` }];
  }

  function goNext() {
    const errs = step === 3 ? [] : [...validateStep(draft, step, Date.now()), ...(step === 1 ? imageFieldErrors() : [])];
    if (errs.length > 0) show(step, errs);
    else show((step + 1) as LiveStep, []);
  }

  const accountInput = (): AccountSaveInput => {
    const { title, images } = latest.current;
    const { registered } = autosave.value();
    return { title, images, ...(registered ? { productionId: registered.productionId } : {}) };
  };
  const { registration, register, saveSeatmap, uploadImages } = useRegistration(
    {
      draftId: session.draftId,
      autosave,
      sourceOf: media.sourceOf,
      // 계정에 저장한 적이 있을 때만 거기에도 적는다. 적지 못해도 등록은 이어 간다
      account: { sync: async () => (autosave.value().account ? account.save(accountInput()) : undefined), discard: () => account.discard(), settled: () => savingEnds(account) },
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
    steps.clearErrors();
    try {
      const seats = await seatmapErrors();
      if (seats.length > 0) return show(3, seats);
      await register(draft);
      steps.focusTop();
    } catch (e) {
      if (isUnauthorized(e)) {
        leaveForLogin();
        return;
      }
      const failed = await errorsFromFailure(e, draft, autosave.value().seatmap?.doc);
      show(failed[0]!.step, failed);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  if (registration) {
    return (
      <div className="col max-md:hidden" style={{ gap: 20 }} ref={steps.body} tabIndex={-1}>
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

  return (
    <>
      <div className="col max-md:hidden" style={{ gap: 20 }}>
        <WizardStepper view={{ context: 'new', body: { kind: 'step', step } }} />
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
            steps.summary.current = el;
          }}
        />
        {/* 하단 고정 막대에 초점 칸이 가리지 않게 여유를 둔다(WCAG 2.4.11). 등록 중에는 입력을 잠근다 */}
        <div ref={steps.body} tabIndex={-1} className="[&_:is(input,select,textarea,button,a)]:scroll-mb-28 [&_[contenteditable]]:scroll-mb-28" style={{ outline: 'none' }} onFocusCapture={(e) => keepAboveBar(e.target)}>
          <fieldset disabled={submitting} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <StepBody
              step={step}
              inputs={{ draft, update, errorOf: steps.errorOf }}
              session={session}
              onApiError={onApiError}
              media={{ files: media.files, attach: media.attachFiles, drop: media.dropFile }}
            />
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

interface StepBodyProps {
  step: LiveStep;
  inputs: StepProps;
  session: DraftSession;
  onApiError: (e: unknown) => void;
  media: ImageMedia;
}

function StepBody({ step, inputs, session, onApiError, media }: StepBodyProps) {
  switch (step) {
    case 1:
      return <LiveStepBasic {...inputs} onApiError={onApiError} media={media} />;
    case 2:
      return <LiveStepRounds {...inputs} />;
    case 3:
      return <StepSeatmapDraft session={session} error={inputs.errorOf('seatmap')} />;
    case 4:
      return <LiveStepPolicy {...inputs} />;
  }
}
