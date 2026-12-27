'use client';
// 위저드의 입력 값: 초안에서 되살려 시작하고, 바뀔 때마다 이 브라우저의 초안에 넣는다(ADR-0607 결정 2).
// 공연 시작이나 러닝타임이 바뀌면 손대지 않은 종료 예정·입장 시작이 따라간다(ADR-0507 결정 2).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftSession } from '@/features/partner-draft';
import { emptyDraft, packDraft, unpackDraft, type WizardDraft } from './form';
import { followRoundTimes, type TimeBasis } from './round-times';

/** 글은 작아서 멈추면 바로 쓴다. 주기마다 쓰는 것은 useAutosave가 맡는다 */
const TYPING_PAUSE_MS = 1000;

/** onChanged에는 고친 칸과 함께 채운 칸을 준다. 그릴 때마다 바뀌지 않는 함수여야 한다 */
export function useWizardInput({ autosave, content }: DraftSession, onChanged: (fields: readonly string[]) => void) {
  const [draft, setDraft] = useState<WizardDraft>(() => unpackDraft(content.wizard) ?? emptyDraft());
  /** 화면을 그리기 전에도 가장 새 입력을 읽는다(한 번에 여러 칸이 바뀔 때) */
  const latest = useRef(draft);
  /** 회차(key)마다 자동 값을 계산한 바탕 */
  const timeBases = useRef(new Map<string, TimeBasis>());

  useEffect(() => {
    const timer = setTimeout(() => void autosave.flush(), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft, autosave]);

  const update = useCallback(
    (patch: Partial<WizardDraft>, field: string) => {
      const before = latest.current;
      const typed = { ...before, ...patch };
      const next = { ...typed, rounds: followRoundTimes(before, typed, timeBases.current) };
      latest.current = next;
      autosave.change({ wizard: packDraft(next) });
      setDraft(next);
      const filled = next.rounds.flatMap((r, i) => (r === typed.rounds[i] ? [] : [`rounds.${i}.endsAt`, `rounds.${i}.entryOpensAt`]));
      onChanged([field, ...filled]);
    },
    [autosave, onChanged],
  );

  return { draft, latest, update };
}
