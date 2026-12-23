'use client';
// SCR-024 판매 정책 화면의 라이브 모드(ADR-0261, ADR-0520, d5 §6.7). 읽기 넷(공연·좌석맵의 등급·정책·명단)을 따로 하고 나눠 준다.
// 하나가 실패해도 나머지는 쓸 수 있고, 다시 읽기는 그 하나만 읽는다. 규칙은 규칙 목록이 들고 있어 다른 읽기가 건드리지 않는다.
import { useRef, useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { isNotFound } from '@/shared/api/problem';
import { useLeaveGuard } from '@/shared/lib/use-leave-guard';
import { ErrorCard, LoadingCard, useAsync, useLastData } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { EventNotFound, LiveEventFrame, useProductionDetail } from '@/widgets/event-context';
import { listEligibility, readPriceTiers } from '../../model/api';
import { isSuspended } from '../../model/failures';
import { editBlockOf, referenceOf, type EditBlock } from '../../model/reference';
import { afterSave, ruleStateOf } from '../../model/rule-state';
import { usePolicyRules, type RuleItem } from '../../model/use-policy-rules';
import { useRuleForm } from '../../model/use-rule-form';
import { EligibilityLists } from './EligibilityLists';
import { RuleEditor } from './RuleEditor';
import { RuleList } from './RuleList';
import { SaveBar } from './SaveBar';
import { Simulation } from './Simulation';

const BLOCK_ID = 'policy-edit-block';
const REREADING: EditBlock = { text: '판매 정책을 다시 불러오는 중입니다' };

export function LiveSalePolicy({ productionId }: { productionId: string }) {
  const production = useProductionDetail(productionId);
  const tiers = useAsync(`tiers:${productionId}`, (signal) => readPriceTiers(productionId, signal));
  const lists = useAsync(`lists:${productionId}`, (signal) => listEligibility(productionId, signal));
  const knownLists = useLastData(lists) ?? [];
  const { isMember, noteRefusal } = useAdminGate();

  // 답을 기다리는 사이 공연을 다시 읽었을 수 있어 마지막 것을 고친다
  const latestProduction = useRef(production);
  latestProduction.current = production;

  /** 서버가 판매 중지라고 거절했으면 머리와 규칙의 상태도 그렇게 바꾼다 */
  function noteSuspension(error: unknown) {
    const { status, data, setData } = latestProduction.current;
    if (isSuspended(error) && status === 'ready') setData({ ...data, saleReview: 'SUSPENDED' });
  }

  const rules = usePolicyRules(productionId, {
    onSaved: (pending) => {
      const { status, data, setData } = latestProduction.current;
      if (status === 'ready') setData(afterSave(data, pending));
      // 서버는 규칙을 저장하며 그 규칙이 쓰는 명단의 잠금 시각을 다시 정한다
      lists.reload();
    },
    onSaveFailed: (error) => {
      noteRefusal(error);
      noteSuspension(error);
    },
  });
  const editor = useRuleForm(rules);
  /** 적던 폼을 버리고 할 일. 버려도 되는지 묻는 중이다 */
  const [afterDiscard, setAfterDiscard] = useState<{ run: () => void } | null>(null);
  const leaveGuard = useLeaveGuard(rules.hasChanges || editor.isTouched);

  if (rules.policy.status === 'failed' && isNotFound(rules.policy.error)) return <EventNotFound />;

  const reference = referenceOf(production, tiers);
  const block = rules.work === 'rereading' ? REREADING : editBlockOf(production, tiers);
  const approval = production.status === 'ready' ? production.data : null;
  const isAdminOnly = isMember && approval?.hasApprovalHistory === true;
  const ruleValues = rules.items.map((x) => x.rule);
  const gradeName = (id: string) => reference?.tiers.find((x) => x.tierId === id)?.name ?? `등급 ${id}`;

  /** 폼을 다른 규칙으로 바꾼다. 적던 값이 있으면 버려도 되는지 먼저 묻는다 */
  function leaveForm(run: () => void) {
    if (editor.isTouched) setAfterDiscard({ run });
    else run();
  }

  function removeRule(item: RuleItem) {
    rules.remove(item.id);
    if (editor.item?.id === item.id) editor.openNew();
  }

  return (
    <LiveEventFrame productionId={productionId} production={production} current="policy">
      <div className="banner banner-warning">
        <i className="ic ic-alert" aria-hidden="true" />
        <div className="banner-body">승인 뒤 판매 정책을 바꾸면 다시 판매 승인을 받고, 오픈 전이면 오픈 예약이 멈춥니다</div>
      </div>
      <div className="grid items-start gap-4 md:gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="col min-w-0 gap-4 md:gap-5">
          {rules.policy.status === 'loading' ? <LoadingCard label="판매 정책을 불러오는 중입니다" /> : null}
          {rules.policy.status === 'failed' ? (
            <ErrorCard title="판매 정책을 불러오지 못했습니다" error={rules.policy.error} onRetry={rules.readFirst} fallback="잠시 뒤 다시 불러와 주세요." />
          ) : null}
          {rules.policy.status === 'ready' ? (
            <section className="card col" style={{ overflow: 'hidden' }} aria-labelledby="h-live-rules">
              <RuleList
                items={rules.items}
                selectedId={editor.item?.id ?? null}
                stateOf={(item) => ruleStateOf({ isUnsaved: rules.isUnsaved(item), pending: rules.pending, approval })}
                gradeName={gradeName}
                onNew={() => leaveForm(editor.openNew)}
                onPick={(item) => leaveForm(() => editor.openRule(item))}
                onRemove={removeRule}
              />
              <SaveBar
                rules={rules}
                block={block ? { id: BLOCK_ID } : isAdminOnly ? { id: 'policy-admin-reason', text: '판매 승인을 받은 공연의 판매 정책은 파트너 관리자만 저장할 수 있습니다' } : null}
                onReread={() => {
                  // 고치던 규칙은 서버의 것으로 바뀌었다. 새로 적던 규칙은 그대로 둔다
                  if (editor.item !== null) editor.openNew();
                }}
              />
            </section>
          ) : null}
          <EligibilityLists productionId={productionId} read={lists} rules={ruleValues} onFailed={noteSuspension} />
          <BigScreenNotice
            title="규칙 편집과 시뮬레이션은 태블릿이나 데스크톱에서 합니다"
            body="새 규칙 저장·JSON 보기·판매 자격 명단 올리기도 큰 화면에서 합니다"
          />
        </div>

        {rules.policy.status === 'ready' ? (
          <div className="col min-w-0 gap-4 md:gap-5">
            <RuleEditor
              productionId={productionId}
              editor={editor}
              rules={ruleValues}
              lists={{ items: knownLists, isComplete: lists.status === 'ready' }}
              reference={reference}
              block={block}
              blockId={BLOCK_ID}
            />
            <Simulation rules={ruleValues} reference={reference} lists={knownLists} />
          </div>
        ) : null}
      </div>
      {afterDiscard ? (
        <ConfirmDialog
          title="적던 규칙을 버릴까요?"
          confirmLabel="버리고 넘어가기"
          onCancel={() => setAfterDiscard(null)}
          onConfirm={() => {
            setAfterDiscard(null);
            afterDiscard.run();
          }}
        >
          <p>폼에 적은 값을 아직 규칙에 넣지 않았습니다. 넘어가면 그 값은 사라집니다.</p>
        </ConfirmDialog>
      ) : null}
      {leaveGuard.isAsking ? (
        <ConfirmDialog title="저장하지 않고 떠날까요?" confirmLabel="저장하지 않고 떠나기" onCancel={leaveGuard.stay} onConfirm={leaveGuard.leave}>
          <p>저장하지 않은 규칙이나 적던 값이 있습니다. 떠나면 사라집니다.</p>
        </ConfirmDialog>
      ) : null}
    </LiveEventFrame>
  );
}
