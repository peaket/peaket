'use client';
// SCR-024 규칙 목록의 저장하지 않은 변경(ADR-0520 결정 5). 넣기·고치기·지우기는 목록만 바꾸고 [판매 정책 저장]이 통째로 보낸다.
// 규칙은 이름이 겹칠 수 있고 지우면 차례가 밀리므로, 읽을 때 붙인 번호(id)로만 가리킨다. 보낼 때는 서버가 준 규칙을 고쳐 적지 않는다.
import { useEffect, useRef, useState } from 'react';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { isAnswerLost } from '@/shared/api/problem';
import { readPolicy, savePolicy } from './api';
import { saveFailureOf, type SaveFailure } from './failures';
import { isSameRule } from './form';

export interface RuleItem {
  id: number;
  rule: SalePolicyRule;
}

type Policy =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | { status: 'ready'; saved: readonly RuleItem[]; items: readonly RuleItem[]; version: number; pending: boolean };

/** 마지막 저장의 결과 */
export type SaveOutcome = { kind: 'none' } | { kind: 'saved' } | ({ kind: 'failed' } & SaveFailure);

export interface PolicyRulesOptions {
  onSaved: (pending: boolean) => void;
  onSaveFailed: (error: unknown) => void;
}

const isUnsavedIn = (saved: readonly RuleItem[], item: RuleItem) => !saved.some((x) => x.id === item.id && x.rule === item.rule);

export function usePolicyRules(productionId: string, { onSaved, onSaveFailed }: PolicyRulesOptions) {
  const [policy, setPolicy] = useState<Policy>({ status: 'loading' });
  const [outcome, setOutcome] = useState<SaveOutcome>({ kind: 'none' });
  const [work, setWork] = useState<'idle' | 'saving' | 'rereading'>('idle');
  const [rereadError, setRereadError] = useState<unknown>(null);
  // 같은 틱에 두 번 눌러도 한 번만 간다
  const isWorking = useRef(false);
  const lastId = useRef(0);
  /** 저장의 답을 잃은 적이 있는가. 새 판을 받을 때까지 기억한다 */
  const wasLost = useRef(false);
  const reading = useRef<AbortController | null>(null);

  async function read(signal: AbortSignal): Promise<Policy> {
    const { rules, version, pending } = await readPolicy(productionId, signal);
    wasLost.current = false;
    const saved = rules.map((rule) => ({ id: (lastId.current += 1), rule }));
    return { status: 'ready', saved, items: saved, version, pending };
  }

  function readFirst() {
    reading.current?.abort();
    const abort = new AbortController();
    reading.current = abort;
    const settle = (next: Policy) => {
      if (!abort.signal.aborted) setPolicy(next);
    };
    setPolicy({ status: 'loading' });
    read(abort.signal).then(settle, (error: unknown) => settle({ status: 'failed', error }));
  }

  useEffect(() => {
    readFirst();
    return () => reading.current?.abort();
    // 화면은 공연마다 새로 그린다(SalePolicyPage의 key). 처음 한 번만 읽는다
  }, []);

  /** 한 번에 하나만 한다: 저장과 다시 불러오기가 겹치면 어느 판의 규칙인지 알 수 없다 */
  async function exclusively(kind: 'saving' | 'rereading', run: () => Promise<void>) {
    if (isWorking.current) return;
    isWorking.current = true;
    setWork(kind);
    try {
      await run();
    } finally {
      isWorking.current = false;
      setWork('idle');
    }
  }

  /** 저장하지 않은 규칙을 버리고 서버의 것으로 바꾼다. 읽지 못하면 아무것도 버리지 않는다. 바꿨으면 true */
  async function reread(): Promise<boolean> {
    let isReplaced = false;
    await exclusively('rereading', async () => {
      setRereadError(null);
      try {
        setPolicy(await read(new AbortController().signal));
        setOutcome({ kind: 'none' });
        isReplaced = true;
      } catch (error) {
        setRereadError(error);
      }
    });
    return isReplaced;
  }

  async function save() {
    if (policy.status !== 'ready') return;
    const { items: sent, version } = policy;
    const rules = sent.map((x) => x.rule);
    await exclusively('saving', async () => {
      setOutcome({ kind: 'none' });
      setRereadError(null);
      try {
        const answer = await savePolicy(productionId, version, rules);
        // 저장하는 사이 넣거나 지운 것은 저장된 것이 아니다. 보낸 목록만 저장된 것으로 둔다
        setPolicy((now) => (now.status === 'ready' ? { ...now, saved: sent, version: answer.version, pending: answer.pending } : now));
        wasLost.current = false;
        setOutcome({ kind: 'saved' });
        onSaved(answer.pending);
      } catch (error) {
        setOutcome({ kind: 'failed', ...saveFailureOf(error, rules, wasLost.current) });
        if (isAnswerLost(error)) wasLost.current = true;
        onSaveFailed(error);
      }
    });
  }

  const edit = (change: (items: readonly RuleItem[], saved: readonly RuleItem[]) => readonly RuleItem[]) =>
    setPolicy((now) => (now.status === 'ready' ? { ...now, items: change(now.items, now.saved) } : now));

  /** id의 규칙을 제자리에서 바꾼다. null이면 맨 뒤에 더한다 */
  function put(id: number | null, rule: SalePolicyRule) {
    if (id === null) {
      const added = { id: (lastId.current += 1), rule };
      return edit((items) => [...items, added]);
    }
    edit((items, saved) => {
      // 뜻이 저장된 것과 같아졌으면 저장된 규칙 그대로 둔다. 바뀐 것이 아니고, 적은 꼴도 바뀌지 않는다
      const original = saved.find((x) => x.id === id);
      const next = original && isSameRule(original.rule, rule) ? original : { id, rule };
      return items.map((x) => (x.id === id ? next : x));
    });
  }

  const remove = (id: number) => edit((items) => items.filter((x) => x.id !== id));

  const isReady = policy.status === 'ready';
  const saved = isReady ? policy.saved : [];
  const items = isReady ? policy.items : [];
  const isUnsaved = (item: RuleItem) => isUnsavedIn(saved, item);

  return {
    policy,
    items,
    pending: isReady && policy.pending,
    isUnsaved,
    hasChanges: items.length !== saved.length || items.some((x, i) => x.id !== saved[i]?.id || isUnsaved(x)),
    outcome,
    rereadError,
    work,
    readFirst,
    reread,
    save,
    put,
    remove,
  };
}

export type PolicyRules = ReturnType<typeof usePolicyRules>;
