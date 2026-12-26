'use client';
// SCR-021 새 공연 등록의 실제 위저드(/events/new, ADR-0245). ?state=가 있으면 퍼블리싱 화면을 그리고 이 부품은 쓰지 않는다.
// 입력과 고른 이미지는 이 브라우저에 계정별로 자동 저장하고(ADR-0607), 4단계 끝에서 POST /v1/partner/productions 한 번으로 등록한다.
// 이미지는 등록이 성공한 바로 뒤에 포스터부터 한 장씩 올린다(올리기 코드는 그때 늦게 싣는다, ADR-0257 결정 4).
// 공연 시작이나 러닝타임이 바뀌면 손대지 않은 종료 예정·입장 시작이 따라간다(ADR-0507 결정 2).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStickyInset } from '@peaket/ds/sticky-inset';
import { useAutosave, useDraftOwner, useNewDraft, type DraftSession, type SaveState } from '@/features/partner-draft';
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
import { fileState, useImageFiles } from './image-files';
import { StepSeatmapDraft } from './StepSeatmapDraft';
import { DraftChooser } from './DraftChooser';
import { useRegistration } from './use-registration';

type LiveStep = 1 | 2 | 3 | 4;

/** 글은 작아서 멈추면 바로 쓴다. 주기마다 쓰는 것은 useAutosave가 맡는다 */
const TYPING_PAUSE_MS = 1000;
const BAR = 'card row sticky bottom-3 z-10 max-md:hidden max-lg:bottom-0 max-lg:rounded-none';
const BAR_STYLE = { padding: '12px 16px', gap: 8, boxShadow: 'var(--shadow-sm)' } as const;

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

/** 한국 시각 HH:MM:SS */
const kstClock = (t: number) => new Date(t + 9 * 3_600_000).toISOString().slice(11, 19);

function saveTextOf(save: SaveState): string {
  if (save.status === 'failed') return '이 브라우저에 자동 저장하지 못했습니다';
  return save.status === 'saved' ? `이 브라우저에 자동 저장됨 ${kstClock(save.at)} KST` : '';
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

/** 어느 초안을 열지 정한 뒤 입력 화면을 그린다. 초안이 바뀌면 화면을 새로 그린다 */
export function LiveWizard() {
  usePostcodeDocument();
  const { start, resume, discard, startOver } = useNewDraft(useDraftOwner());
  if (start.status === 'loading') {
    return (
      <p className="t-sm muted max-md:hidden" role="status">
        작성하던 내용을 확인하는 중입니다
      </p>
    );
  }
  if (start.status === 'choosing') return <DraftChooser records={start.records} inUse={start.inUse} onResume={resume} onDiscard={discard} onNew={startOver} />;
  return <WizardForm key={start.session.draftId} session={start.session} onStartOver={startOver} />;
}

function WizardForm({ session, onStartOver }: { session: DraftSession; onStartOver: () => void }) {
  const { autosave } = session;
  const [draft, setDraft] = useState<WizardDraft>(() => unpackDraft(session.content.wizard) ?? emptyDraft());
  /** 화면을 그리기 전에도 가장 새 입력을 읽는다(한 번에 여러 칸이 바뀔 때) */
  const latest = useRef(draft);
  const [step, setStep] = useState<LiveStep>(1);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const save = useAutosave(autosave);
  const [restored, setRestored] = useState(session.restoredFrom !== null);
  const [submitting, setSubmitting] = useState(false);
  const media = useImageFiles(session.files);
  const sending = useRef(false);
  /** 회차(key)마다 자동 값을 계산한 바탕 */
  const timeBases = useRef(new Map<string, TimeBasis>());
  // 하단 실행 막대의 그려진 높이를 문서 스크롤 여백으로 넘긴다(docs/frontend.md §5.11, WCAG 2.4.11)
  const barInset = useStickyInset('bottom');

  useEffect(() => {
    const timer = setTimeout(() => void autosave.flush(), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft, autosave]);

  const attachFiles = useCallback(
    (pairs: readonly [string, File][]) => {
      media.attach(pairs);
      for (const [key, file] of pairs) void autosave.putFile(key, file);
    },
    [media.attach, autosave],
  );
  const dropFile = useCallback(
    (key: string) => {
      media.drop(key);
      void autosave.removeFile(key);
    },
    [media.drop, autosave],
  );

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

  const fileOf = useCallback((key: string) => media.files.get(key)?.file, [media.files]);
  const { registration, register, saveSeatmap, uploadImages } = useRegistration({ autosave, fileOf, onUnauthorized: leaveForLogin }, draft.images);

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
        <ErrorSummary
          errors={errors}
          refCallback={(el) => {
            summary.current = el;
          }}
        />
        {/* 하단 고정 막대에 초점 칸이 가리지 않게 여유를 둔다(WCAG 2.4.11). 등록 중에는 입력을 잠근다 */}
        <div ref={body} tabIndex={-1} className="[&_:is(input,select,textarea,button,a)]:scroll-mb-28 [&_[contenteditable]]:scroll-mb-28" style={{ outline: 'none' }} onFocusCapture={(e) => keepAboveBar(e.target)}>
          <fieldset disabled={submitting} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {step === 1 ? <LiveStepBasic {...props} onApiError={onApiError} media={{ files: media.files, attach: attachFiles, drop: dropFile }} /> : step === 2 ? <LiveStepRounds {...props} /> : step === 3 ? <StepSeatmapDraft autosave={autosave} error={errorOf('seatmap')} /> : <LiveStepPolicy {...props} />}
          </fieldset>
        </div>
      </div>

      <div className={BAR} style={BAR_STYLE} ref={barInset}>
        <button className="btn btn-outline" type="button" disabled={step === 1 || submitting} aria-describedby={step === 1 ? 'l-prev-why' : undefined} onClick={() => show((step - 1) as LiveStep, [])}>
          <i className="ic ic-arrow-left" aria-hidden="true" />
          이전
        </button>
        {step === 1 ? (
          <span className="sr-only" id="l-prev-why">
            1단계라 이전 단계가 없습니다
          </span>
        ) : null}
        <span className="t-sm muted grow" role="status" style={{ textAlign: 'right' }}>
          {saveTextOf(save)}
        </span>
        <button className="btn btn-secondary" type="button" disabled={submitting} onClick={() => void autosave.flush()}>
          임시저장
        </button>
        {step < 4 ? (
          <button className="btn btn-primary" type="button" onClick={goNext}>
            다음
            <i className="ic ic-arrow-right" aria-hidden="true" />
          </button>
        ) : (
          <button className="btn btn-primary" type="button" aria-busy={submitting || undefined} aria-disabled={submitting || undefined} onClick={() => void submit()}>
            {submitting ? <span className="spinner" aria-hidden="true" /> : null}
            공연 등록
          </button>
        )}
      </div>
    </>
  );
}
