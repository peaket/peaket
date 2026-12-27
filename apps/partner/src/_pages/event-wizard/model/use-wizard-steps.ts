'use client';
// 위저드의 지금 단계와 그 단계에서 보일 오류. 단계를 옮기면 초점도 함께 옮긴다. 보던 단계는 초안에 적어 다음에 거기서 이어 간다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftAutosave } from '@/features/partner-draft';
import { clearFieldErrors, type FieldError } from './form';

/** 등록 화면의 단계: 1 기본 정보 · 2 회차 · 3 좌석맵 · 4 판매 정책 */
export type LiveStep = 1 | 2 | 3 | 4;
export const LAST_STEP: LiveStep = 4;
const isLiveStep = (n: number | undefined): n is LiveStep => n !== undefined && 1 <= n && n <= LAST_STEP;

export function useWizardSteps(autosave: DraftAutosave, initialStep: number | undefined) {
  const [step, setStep] = useState<LiveStep>(() => (isLiveStep(initialStep) ? initialStep : 1));
  const [errors, setErrors] = useState<FieldError[]>([]);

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
  const focusTop = () => setFocusTick((t) => t + 1);

  return {
    step,
    errors,
    errorOf: (field: string) => errors.find((e) => e.field === field)?.message,
    summary,
    body,
    focusTop,
    /** 그 단계를 보이고 오류를 알린다. 지금 단계에 머물 때도 부른다 */
    show: (next: LiveStep, errs: FieldError[]) => {
      autosave.change({ step: next });
      void autosave.flush();
      setErrors(errs);
      setStep(next);
      focusTop();
    },
    clearErrors: () => setErrors([]),
    /** 고친 칸들의 오류를 지운다 */
    clearErrorsOf: useCallback((fields: readonly string[]) => setErrors((es) => fields.reduce(clearFieldErrors, es)), []),
  };
}
