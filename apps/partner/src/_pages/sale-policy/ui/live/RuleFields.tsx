'use client';
// SCR-024 규칙 폼의 칸들: 이름과, 고른 종류의 칸(선예매 창·명단·한도 / 등급 / 취소 공제율).
import Link from 'next/link';
import { Select, type SelectOption } from '@peaket/ds/Select';
import { TextField } from '@peaket/ds/TextField';
import { routes } from '@/shared/config/routes';
import type { EligibilityList } from '../../model/api';
import type { FormNumber } from '../../model/form';
import type { PolicyReference } from '../../model/reference';
import type { RuleField } from '../../model/rule-check';
import type { RuleFormState } from '../../model/use-rule-form';

/** 고를 수 있는 명단. isComplete가 false면 목록을 읽지 못했거나 읽는 중이라 빠진 것이 있을 수 있다 */
export interface ListChoices {
  items: readonly EligibilityList[];
  isComplete: boolean;
}

export interface RuleFieldsProps {
  editor: RuleFormState;
  lists: ListChoices;
  reference: PolicyReference | null;
  productionId: string;
  /** 좌석맵을 먼저 만들라는 글의 id */
  noSeatmapId: string;
}

const numberOf = (value: string): FormNumber => (value === '' ? null : Number(value));
const textOf = (value: FormNumber): string => (value === null ? '' : String(value));

export function RuleFields({ editor, lists, reference, productionId, noSeatmapId }: RuleFieldsProps) {
  const { form, issues, change } = editor;
  const errorOf = (field: RuleField) => issues.find((x) => x.field === field)?.message;

  return (
    <>
      <TextField id="rule-name" label="규칙 이름" size="sm" value={form.name} onChange={(e) => change({ name: e.target.value })} error={errorOf('name')} />
      {form.kind === 'presale' ? (
        <div className="grid grid-cols-2 items-start gap-3">
          <TextField
            id="rule-from"
            label="적용 시작(KST, 비우면 기간 없음)"
            size="sm"
            type="datetime-local"
            value={form.from}
            onChange={(e) => change({ from: e.target.value })}
            error={errorOf('from')}
          />
          <TextField
            id="rule-to"
            label="적용 끝(KST, 비우면 계속)"
            size="sm"
            type="datetime-local"
            value={form.to}
            onChange={(e) => change({ to: e.target.value })}
            error={errorOf('to')}
          />
          <Select
            id="rule-list"
            label="판매 자격 명단"
            size="sm"
            value={form.listKey}
            onChange={(e) => change({ listKey: e.target.value })}
            options={listOptions(form.listKey, lists)}
            hint={lockHint(form.from, reference)}
            error={errorOf('listKey')}
          />
          <TextField
            id="rule-limit"
            label="1인 한도(매)"
            size="sm"
            type="number"
            min={1}
            value={textOf(form.limit)}
            onChange={(e) => change({ limit: numberOf(e.target.value) })}
            hint={reference?.mayHaveOldLimits ? '한도를 바꾼 회차가 승인을 기다리고 있으면 저장할 때 서버가 바뀐 한도로 확인합니다' : undefined}
            error={errorOf('limit')}
          />
        </div>
      ) : null}
      {form.kind === 'grade' ? (
        reference === null ? (
          <p className="t-sm muted">등급을 읽은 뒤에 고를 수 있습니다</p>
        ) : reference.tiers.length === 0 ? (
          <p className="t-sm" id={noSeatmapId}>
            좌석맵을 먼저 만들어야 등급을 고를 수 있습니다.{' '}
            <Link className="link" href={routes.eventTab(productionId, 'seatmap')}>
              좌석맵으로 가기
            </Link>
          </p>
        ) : (
          <Select
            id="rule-grade"
            label="판매하지 않을 등급"
            size="sm"
            value={form.grade}
            onChange={(e) => change({ grade: e.target.value })}
            options={gradeOptions(form.grade, reference)}
            error={errorOf('grade')}
          />
        )
      ) : null}
      {form.kind === 'refund' ? (
        <div className="grid grid-cols-3 items-start gap-3">
          <TextField
            id="rule-days-from"
            label="남은 일수 이상"
            size="sm"
            type="number"
            min={0}
            value={textOf(form.daysFrom)}
            onChange={(e) => change({ daysFrom: numberOf(e.target.value) })}
            error={errorOf('daysFrom')}
          />
          <TextField
            id="rule-days-to"
            label="남은 일수 이하"
            size="sm"
            type="number"
            min={0}
            value={textOf(form.daysTo)}
            onChange={(e) => change({ daysTo: numberOf(e.target.value) })}
            error={errorOf('daysTo')}
          />
          <TextField
            id="rule-rate"
            label="공제율(%)"
            size="sm"
            type="number"
            min={0}
            max={100}
            value={textOf(form.rate)}
            onChange={(e) => change({ rate: numberOf(e.target.value) })}
            error={errorOf('rate')}
          />
        </div>
      ) : null}
    </>
  );
}

/** 이 규칙이 쓰는 명단이 언제 잠기는가(core-svc lockTime, ADR-0261 결정 7). 승인 이력이 있으면 바꾼 규칙은 승인된 뒤부터 센다 */
function lockHint(from: string, reference: PolicyReference | null): string {
  const start = from === '' ? '적용 시작을 비우면 가장 이른 회차의 오픈' : '적용 시작';
  const at = reference?.hasApprovalHistory ? '이 규칙이 승인되는 대로' : '저장하는 즉시';
  return `${start} 24시간 전부터 명단을 바꾸거나 지울 수 없습니다. 그때가 이미 지났으면 ${at} 잠기고, 한 번 잠긴 명단은 풀리지 않습니다`;
}

/** 지금 값이 목록에 없으면 그 값을 그대로 보인다. 빼면 브라우저가 첫 선택지를 고른 것처럼 보인다 */
function withCurrent(options: SelectOption[], current: string, label: string): SelectOption[] {
  return current === '' || options.some((x) => x.value === current) ? options : [...options, { value: current, label }];
}

function listOptions(current: string, { items, isComplete }: ListChoices): SelectOption[] {
  const known = [{ value: '', label: '명단을 골라 주세요' }, ...items.map((x) => ({ value: x.key, label: `${x.name} (${x.key})` }))];
  return withCurrent(known, current, isComplete ? `${current} (지금 목록에 없음)` : current);
}

function gradeOptions(current: string, reference: PolicyReference): SelectOption[] {
  const known = [{ value: '', label: '등급을 골라 주세요' }, ...reference.tiers.map((x) => ({ value: x.tierId, label: x.name }))];
  return withCurrent(known, current, `${current} (지금 좌석맵에 없음)`);
}
