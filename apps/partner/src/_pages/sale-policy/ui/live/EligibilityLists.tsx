'use client';
// SCR-024 판매 자격 명단(d5 §6.7, ADR-0261 결정 6·7, ADR-0520 결정 6): 목록과 지우기. 올리기는 EligibilityUpload가 맡는다.
// 명단만 읽고 명단만 다시 읽는다. 저장하지 않은 규칙과 적던 폼은 건드리지 않는다.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@peaket/ds/Button';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { useAdminGate } from '@/features/admin-only';
import { isNotFound } from '@/shared/api/problem';
import { kstStamp } from '@/shared/lib/kst';
import { ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { deleteEligibility, type EligibilityList } from '../../model/api';
import { isListLocked, removeFailureText } from '../../model/failures';
import { eligibilityListsQuery } from '../../model/queries';
import { EligibilityUpload } from './EligibilityUpload';

const ADMIN_REASON_ID = 'lists-admin-reason';

export interface EligibilityListsProps {
  productionId: string;
  /** 지금 목록의 규칙들. 지울 명단을 쓰는 규칙이 있는지 알린다 */
  rules: readonly SalePolicyRule[];
  /** 명단 요청의 실패를 화면에도 알린다(판매 중지면 머리와 규칙도 바뀐다) */
  onFailed: (error: unknown) => void;
}

const isLocked = (list: EligibilityList) => list.lockedAt !== null && Date.parse(list.lockedAt) <= Date.now();

function lockText(list: EligibilityList): string {
  if (list.lockedAt === null) return '잠금 시각 없음';
  return isLocked(list) ? `${kstStamp(list.lockedAt)}에 잠겼습니다. 바꾸거나 지울 수 없습니다` : `${kstStamp(list.lockedAt)}에 잠깁니다`;
}

const isUsedBy = (rule: SalePolicyRule, key: string) => JSON.stringify(rule).includes(`"has":${JSON.stringify(key)}`);

export function EligibilityLists({ productionId, rules, onFailed }: EligibilityListsProps) {
  const { isMember, noteRefusal } = useAdminGate();
  // 규칙을 저장하거나 명단을 바꾸면 다시 읽는다. 그동안과 실패한 때에도 보이던 목록을 비우지 않는다
  const listsQuery = eligibilityListsQuery(productionId);
  const lists = useQuery(listsQuery);
  const shown = lists.data?.items ?? null;
  /** 지금 서버의 목록이라고 믿어도 되는가. 다시 받는 동안과 실패한 뒤에는 모른다 */
  const isCurrent = lists.isSuccess && !lists.isFetching;
  const queryClient = useQueryClient();
  const reread = () => void queryClient.invalidateQueries({ queryKey: listsQuery.queryKey });
  const [asking, setAsking] = useState<EligibilityList | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function refused(error: unknown) {
    noteRefusal(error);
    onFailed(error);
  }

  async function remove(list: EligibilityList) {
    if (isRemoving) return;
    setIsRemoving(true);
    setFailure(null);
    try {
      await deleteEligibility(productionId, list.key);
      forget(list);
    } catch (error) {
      // 이미 없는 명단이면 지우려던 대로다. 목록만 맞춘다
      if (isNotFound(error)) forget(list);
      else {
        setFailure(removeFailureText(error));
        refused(error);
        if (isListLocked(error)) reread();
      }
    } finally {
      setIsRemoving(false);
      setAsking(null);
    }
  }

  /** 지운 명단을 고를 수 없게 먼저 빼고 서버의 목록을 다시 읽는다. 읽지 못해도 지운 것은 지운 것이다 */
  function forget(list: EligibilityList) {
    queryClient.setQueryData(listsQuery.queryKey, (old) => old && { ...old, items: old.items.filter((x) => x.key !== list.key) });
    reread();
  }

  return (
    <section className="card pad col" style={{ gap: 12 }} aria-labelledby="h-live-lists">
      <h2 className="t-md fw-b" id="h-live-lists">
        판매 자격 명단
      </h2>
      {isMember ? (
        <p className="t-sm tx-warning" id={ADMIN_REASON_ID}>
          명단 올리기와 지우기는 파트너 관리자만 할 수 있습니다
        </p>
      ) : null}
      {lists.isPending ? <LoadingCard label="명단을 불러오는 중입니다" /> : null}
      {lists.isError ? <ErrorCard title="명단을 불러오지 못했습니다" error={lists.error} onRetry={reread} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {lists.isError && shown !== null && shown.length > 0 ? <p className="t-sm muted">아래는 마지막으로 읽은 명단입니다</p> : null}
      {lists.isSuccess && lists.data.items.length === 0 ? <p className="t-sm muted">올린 명단이 없습니다</p> : null}
      {shown !== null && shown.length > 0 ? (
        <ul className="col" style={{ gap: 8 }}>
          {shown.map((list) => (
            <ListRow key={list.key} list={list} adminReasonId={isMember ? ADMIN_REASON_ID : undefined} onRemove={() => setAsking(list)} />
          ))}
        </ul>
      ) : null}
      {failure ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {failure}
        </span>
      ) : null}
      <EligibilityUpload
        productionId={productionId}
        known={isCurrent ? shown : null}
        adminReasonId={isMember ? ADMIN_REASON_ID : undefined}
        onMayHaveChanged={reread}
        onFailed={refused}
      />
      {asking ? (
        <ConfirmDialog title="명단을 지울까요?" confirmLabel="명단 지우기" isBusy={isRemoving} onCancel={() => setAsking(null)} onConfirm={() => void remove(asking)}>
          <p>
            &apos;{asking.name}&apos;({asking.memberCount.toLocaleString('ko-KR')}명)을 지웁니다. 되돌릴 수 없고, 다시 쓰려면 파일을 다시 올려야 합니다.
          </p>
          {rules.some((x) => isUsedBy(x, asking.key)) ? <p>이 명단을 쓰는 규칙이 있습니다. 규칙은 그대로 남고, 명단에 있던 사람은 대상이 아니게 됩니다.</p> : null}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function ListRow({ list, adminReasonId, onRemove }: { list: EligibilityList; adminReasonId?: string; onRemove: () => void }) {
  const lockId = `list-lock-${list.key}`;
  return (
    <li className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
      <span className="col" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-sm fw-b">{list.name}</span>
        <span className="t-xs muted">
          {list.memberCount.toLocaleString('ko-KR')}명 · 키 {list.key}
        </span>
        <span className="t-xs muted" id={lockId}>
          {lockText(list)}
        </span>
      </span>
      <Button variant="text" size="sm" aria-label={`${list.name} 지우기`} disabledReasonId={isLocked(list) ? lockId : adminReasonId} onClick={onRemove}>
        지우기
      </Button>
    </li>
  );
}
