'use client';
// SCR-037 회차 줄의 재입장 정책과 바꾸기(openapi putPartnerEventEntryPolicy, POL-018, ADR-0536).
// 답을 잃거나 판이 다르면(412) 회차를 다시 읽어 지금 값을 보고 말한다.
import { useState } from 'react';
import { putEntryPolicy } from '@/shared/api/partner-live';
import { isAnswerLost, isPreconditionFailed } from '@/shared/api/problem';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { entryPolicyLockText, entryPolicyRefusalText } from '../model/entry-policy';
import type { OpsRound } from '../model/ops-rounds';

export interface EntryPolicyLiveProps {
  round: OpsRound;
  /** 판매가 승인된 적 있는 공연인가. 오픈·입장 시작 뒤의 잠금은 이때만 걸린다 */
  isPublic: boolean;
  nowMs: number;
  /** 회차를 다시 읽는다. 읽지 못하면 null이다 */
  reread: () => Promise<readonly OpsRound[] | null>;
}

/** '…으로 바꾸기'처럼 뒤에 붙일 때 */
const policyTo = (reentryAllowed: boolean): string => (reentryAllowed ? '재입장 허용으로' : '재입장 불허로');
const policyText = (reentryAllowed: boolean): string => (reentryAllowed ? '재입장 허용' : '재입장 불허');

export function EntryPolicyLive({ round, isPublic, nowMs, reread }: EntryPolicyLiveProps) {
  /** 창을 열 때 고른 값. 다시 읽은 회차가 이미 이 값이면 바뀐 것이다 */
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { isSending, send } = useSending();
  const lock = entryPolicyLockText(round, isPublic, nowMs);
  const isOpened = isPublic && round.openAt !== null && nowMs >= Date.parse(round.openAt);

  function open() {
    setNotice(null);
    setError(null);
    setWanted(!round.reentryAllowed);
  }

  function finish(allowed: boolean) {
    setWanted(null);
    setNotice(`${policyTo(allowed)} 바꿨습니다. 스캐너는 다음 동기화(약 1분) 때 바뀝니다.`);
  }

  async function submit(allowed: boolean) {
    setError(null);
    try {
      await putEntryPolicy(round.eventId, allowed, round.version ?? 0);
    } catch (e) {
      await explain(e, allowed);
      return;
    }
    finish(allowed);
    await reread();
  }

  async function explain(e: unknown, allowed: boolean) {
    const isLost = isAnswerLost(e);
    if (!isLost && !isPreconditionFailed(e)) {
      setError(entryPolicyRefusalText(e));
      return;
    }
    const now = (await reread())?.find((r) => r.eventId === round.eventId);
    if (now?.reentryAllowed === allowed) finish(allowed);
    else if (!now) setError('바뀌었는지 확인하지 못했습니다. 화면을 새로 고쳐 지금 정책을 확인해 주세요.');
    else setError(isLost ? '답을 받지 못했고, 아직 바뀌지 않았습니다. 다시 눌러 주세요.' : '다른 사람이 이 회차를 먼저 고쳤습니다. 새로 읽었으니 다시 눌러 주세요.');
  }

  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <span className={round.reentryAllowed ? 'badge badge-success' : 'badge'}>{policyText(round.reentryAllowed)}</span>
        <button
          className="btn btn-outline btn-sm"
          type="button"
          aria-haspopup="dialog"
          aria-disabled={lock !== null || undefined}
          aria-describedby={lock === null ? undefined : 'ep-lock'}
          onClick={lock === null ? open : undefined}
        >
          재입장 정책 바꾸기
        </button>
        {lock === null ? null : (
          <span className="t-xs muted" id="ep-lock">
            {lock}
          </span>
        )}
      </div>
      {notice ? (
        <p className="t-sm" role="status">
          {notice}
        </p>
      ) : null}
      {wanted === null ? null : (
        <ConfirmDialog title={`${policyTo(wanted)} 바꿉니다`} confirmLabel={`${policyTo(wanted)} 바꾸기`} isBusy={isSending} onConfirm={() => void send(() => submit(wanted))} onCancel={() => setWanted(null)}>
          {error ? (
            <p className="tx-danger" role="alert">
              {error}
            </p>
          ) : null}
          <p>{round.startsAtText} 회차에만 적용합니다. 공연 상세의 판매 조건에 바로 공시됩니다.</p>
          {wanted ? (
            <>
              <p>나갈 때 퇴장 스캔을 한 관객만 다시 들어올 수 있습니다. 입장 전에 퇴장 모드로 둘 기기를 정해 주세요.</p>
              <p>{isOpened ? '판매가 시작된 회차라 다시 불허로 되돌릴 수 없습니다.' : '판매가 시작되면 다시 불허로 되돌릴 수 없습니다.'}</p>
            </>
          ) : (
            <p>한 번 입장한 티켓은 다시 들어올 수 없게 됩니다. 퇴장 모드로 둔 기기가 있으면 입장 모드로 바꿔 주세요.</p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
