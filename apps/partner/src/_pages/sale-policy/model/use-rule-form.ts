'use client';
// SCR-024 규칙 폼의 상태: 새 규칙을 적는지 어느 규칙을 고치는지, 적은 값과 칸의 오류.
import { useState } from 'react';
import { editFormOf, isFormRule, newForm, withKind, type FormKind, type RuleForm } from './form';
import type { PolicyReference } from './reference';
import { checkRule, type FormIssue } from './rule-check';
import type { PolicyRules, RuleItem } from './use-policy-rules';

interface Editing {
  /** 고치는 규칙. 새 규칙이면 null */
  item: RuleItem | null;
  form: RuleForm;
  issues: readonly FormIssue[];
}

const blank = (kind?: FormKind): Editing => ({ item: null, form: newForm(kind), issues: [] });

export function useRuleForm(rules: PolicyRules) {
  const [{ item, form, issues }, setEditing] = useState<Editing>(() => blank());
  const opened = item === null ? newForm(form.kind) : editFormOf(item.rule);

  /** 폼 값을 규칙 목록에 넣는다. 틀린 칸이 있으면 넣지 않고 칸에 알린다 */
  function put(reference: PolicyReference) {
    const found = item === null ? -1 : rules.items.findIndex((x) => x.id === item.id);
    const result = checkRule({
      form,
      rules: rules.items.map((x) => x.rule),
      at: found === -1 ? rules.items.length : found,
      ctx: reference.ctx,
      mayHaveOldLimits: reference.mayHaveOldLimits,
    });
    if (!result.ok) {
      setEditing((now) => ({ ...now, issues: result.issues }));
      return;
    }
    rules.put(found === -1 ? null : item!.id, result.rule);
    setEditing(blank(form.kind));
  }

  return {
    item,
    form,
    issues,
    /** 폼으로 고치면 조건이 사라지는 규칙이다. 보기와 지우기만 된다 */
    isLocked: item !== null && !isFormRule(item.rule),
    /** 적었지만 아직 규칙에 넣지 않은 값이 있다 */
    isTouched: JSON.stringify(form) !== JSON.stringify(opened),
    openNew: () => setEditing(blank()),
    openRule: (next: RuleItem) => setEditing({ item: next, form: editFormOf(next.rule), issues: [] }),
    setKind: (kind: FormKind) => setEditing((now) => ({ ...now, form: withKind(now.form, kind), issues: [] })),
    /** 고친 칸의 오류와, 칸을 가리키지 않는 오류를 거둔다 */
    change: (patch: Partial<RuleForm>) =>
      setEditing((now) => ({ ...now, form: { ...now.form, ...patch }, issues: now.issues.filter((x) => x.field !== undefined && !(x.field in patch)) })),
    put,
  };
}

export type RuleFormState = ReturnType<typeof useRuleForm>;
