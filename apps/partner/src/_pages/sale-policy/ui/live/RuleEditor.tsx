'use client';
// SCR-024 규칙 편집(d5 §6.7): 종류별 폼으로만 고치고 JSON은 읽기 전용이다. 폼으로 되돌릴 수 없는 규칙은 보기만 한다(ADR-0520 결정 4).
import { useState } from 'react';
import { Button } from '@peaket/ds/Button';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { FormKind } from '../../model/form';
import type { EditBlock, PolicyReference } from '../../model/reference';
import type { FormIssue } from '../../model/rule-check';
import type { RuleFormState } from '../../model/use-rule-form';
import { CopyTextButton } from '../CopyTextButton';
import { RuleFields, type ListChoices } from './RuleFields';

const KINDS: readonly { kind: FormKind; label: string }[] = [
  { kind: 'presale', label: '선예매 창·자격 명단·1인 한도' },
  { kind: 'grade', label: '등급 판매 여부' },
  { kind: 'refund', label: '취소 공제율 구간' },
];
/** [규칙에 넣기]가 꺼진 까닭이 적힌 자리 */
const LOCKED_ID = 'rule-locked';
const NO_MAP_ID = 'rule-no-map';

export interface RuleEditorProps {
  productionId: string;
  editor: RuleFormState;
  /** 지금 목록의 규칙들(JSON 보기) */
  rules: readonly SalePolicyRule[];
  lists: ListChoices;
  reference: PolicyReference | null;
  block: EditBlock | null;
  /** 막힌 까닭을 적을 자리의 id. 저장 버튼도 이 자리를 가리킨다 */
  blockId: string;
}

export function RuleEditor({ productionId, editor, rules, lists, reference, block, blockId }: RuleEditorProps) {
  const { item, form, isLocked } = editor;
  const needsSeatmap = form.kind === 'grade' && reference !== null && reference.tiers.length === 0;

  function disabledReasonId(): string | undefined {
    if (block !== null) return blockId;
    if (isLocked) return LOCKED_ID;
    return needsSeatmap ? NO_MAP_ID : undefined;
  }

  return (
    <section className="card pad col max-md:hidden" style={{ gap: 12 }} aria-labelledby="h-live-edit">
      <h2 className="t-md fw-b" id="h-live-edit">
        {item === null ? '새 규칙 적기' : isLocked ? '규칙 보기' : '규칙 고치기'}
      </h2>
      {block ? <BlockBanner id={blockId} block={block} /> : null}
      {isLocked ? (
        <LockedRule rule={item!.rule} />
      ) : (
        <>
          <IssueSummary issues={editor.issues} />
          <KindPicker kind={form.kind} onChange={editor.setKind} />
          <RuleFields editor={editor} lists={lists} reference={reference} productionId={productionId} noSeatmapId={NO_MAP_ID} />
          {editor.isTouched ? <p className="t-sm muted">폼에 적은 값은 아직 규칙에 넣지 않았습니다. 넣은 규칙만 저장됩니다.</p> : null}
        </>
      )}
      <div className="row wrap" style={{ gap: 8 }}>
        <Button variant="outline" size="sm" disabledReasonId={disabledReasonId()} onClick={() => reference && editor.put(reference)}>
          폼 값을 규칙에 넣기
        </Button>
      </div>
      {isLocked ? null : <JsonView value={item === null ? rules : item.rule} />}
    </section>
  );
}

function BlockBanner({ id, block }: { id: string; block: EditBlock }) {
  return (
    <div className="banner banner-warning" role={block.retry ? 'alert' : 'status'}>
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 8, alignItems: 'flex-start' }}>
        <span id={id}>{block.text}</span>
        {block.retry ? (
          <Button variant="outline" size="sm" onClick={block.retry}>
            다시 불러오기
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function IssueSummary({ issues }: { issues: readonly FormIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="error-summary" role="alert">
      <strong>입력 오류 {issues.length}개를 고쳐야 규칙에 넣을 수 있습니다</strong>
      {issues.map((x) => (
        <span key={x.message}>{x.message}</span>
      ))}
    </div>
  );
}

function KindPicker({ kind, onChange }: { kind: FormKind; onChange: (kind: FormKind) => void }) {
  return (
    <fieldset className="col" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
      <legend className="label">규칙 종류</legend>
      <div className="row wrap" style={{ gap: 16 }}>
        {KINDS.map((x) => (
          <label key={x.kind} className="check-row t-sm">
            <input className="rd" type="radio" name="rule-kind" checked={kind === x.kind} onChange={() => onChange(x.kind)} />
            {x.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function LockedRule({ rule }: { rule: SalePolicyRule }) {
  return (
    <>
      <div className="banner banner-info" role="note">
        <i className="ic ic-lock" aria-hidden="true" />
        <div className="banner-body" id={LOCKED_ID}>
          <span className="banner-title">이 화면에서 고칠 수 없는 조건이 있습니다</span>
          폼으로 고치면 그 조건이 사라지기 때문입니다. 보거나 지울 수만 있고, 다른 규칙을 저장해도 이 규칙은 그대로 갑니다.
        </div>
      </div>
      <JsonText value={rule} />
    </>
  );
}

function JsonView({ value }: { value: unknown }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button style={{ alignSelf: 'flex-start' }} variant="text" size="sm" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)}>
        JSON 보기
      </Button>
      {isOpen ? <JsonText value={value} /> : null}
    </>
  );
}

function JsonText({ value }: { value: unknown }) {
  const json = JSON.stringify(value, null, 2);
  return (
    <div className="col" style={{ gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
      <pre className="code" tabIndex={0} aria-label="규칙 JSON, 읽기 전용" style={{ whiteSpace: 'pre', overflowX: 'auto', padding: 12, margin: 0, width: '100%' }}>
        {json}
      </pre>
      <CopyTextButton className="btn btn-outline btn-sm" text={json} />
    </div>
  );
}
