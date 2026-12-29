'use client';
// 공연 관리의 '작성 중': 내 계정에 임시저장한 초안을 이어서 하거나 지운다(ADR-0607 결정 10). 초안이 없으면 자리도 없다.
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteAccountDraft, type AccountDraftHead } from '@/features/partner-draft/browser';
import { problemMessage } from '@/shared/api/problem';
import { routes } from '@/shared/config/routes';
import { kstDate, kstStamp } from '@/shared/lib/kst';
import { Modal } from '@/shared/ui/Modal';
import { myDraftsQuery } from '../model/queries';

const STEP_NAMES = ['기본 정보', '회차·가격·입장 정책', '좌석맵', '판매 정책', '판매자 정보·승인 요청'];

const titleOf = (d: AccountDraftHead): string => d.title || '이름 없는 공연';
/** 공연의 좌석맵 초안은 공연 ID를 초안 ID로 쓴다(ADR-0607 결정 9) */
const isSeatmapDraft = (d: AccountDraftHead): boolean => d.productionId === d.draftId;
const resumeHref = (d: AccountDraftHead): string => (isSeatmapDraft(d) ? routes.eventTab(d.draftId, 'seatmap') : routes.eventDraft(d.draftId));

function progressOf(d: AccountDraftHead): string {
  if (isSeatmapDraft(d)) return '등록한 공연의 좌석맵';
  if (d.productionId !== null) return '공연은 등록했고 남은 일이 있습니다';
  return `새 공연, ${d.step}단계 ${STEP_NAMES[d.step - 1] ?? ''}`;
}

export function MyDrafts() {
  const queryClient = useQueryClient();
  const drafts = useQuery(myDraftsQuery);
  const [asked, setAsked] = useState<AccountDraftHead | null>(null);
  const remove = useMutation({
    mutationFn: deleteAccountDraft,
    onSuccess: async (_, draftId) => {
      // 답을 기다리다 닫고 다른 초안의 창을 열었을 수 있다
      setAsked((now) => (now?.draftId === draftId ? null : now));
      await queryClient.invalidateQueries({ queryKey: myDraftsQuery.queryKey });
    },
  });
  const close = () => {
    setAsked(null);
    remove.reset();
  };

  if (drafts.isError) {
    return (
      <div className="banner banner-warning" role="status">
        <div className="banner-body">작성 중인 임시저장을 불러오지 못했습니다.</div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void drafts.refetch()}>
          다시 시도
        </button>
      </div>
    );
  }
  if (!drafts.data || drafts.data.length === 0) return null;
  return (
    <section className="col gap-3" aria-labelledby="h-my-drafts">
      <div className="section-title">
        <h2 id="h-my-drafts">작성 중</h2>
      </div>
      <p className="t-sm muted">내 계정에 임시저장한 것이고 나만 봅니다. 다른 컴퓨터에서도 이어서 할 수 있습니다.</p>
      <ul className="col" style={{ gap: 8 }}>
        {drafts.data.map((d) => (
          <li key={d.draftId} className="card pad row wrap" style={{ gap: 10 }}>
            <div className="col grow" style={{ gap: 2 }}>
              <span className="fw-b">{titleOf(d)}</span>
              <span className="t-xs muted">{progressOf(d)}</span>
              <span className="t-xs muted">{`${kstStamp(d.updatedAt)}에 임시저장, ${kstDate(d.expiresAt)}에 지워짐`}</span>
            </div>
            <Link className="btn btn-primary btn-sm" href={resumeHref(d)} aria-label={`${titleOf(d)} 이어서 하기`}>
              이어서 하기
            </Link>
            <button className="btn btn-outline btn-sm" type="button" aria-label={`${titleOf(d)} 임시저장 삭제`} onClick={() => setAsked(d)}>
              삭제
            </button>
          </li>
        ))}
      </ul>
      {asked ? (
        <Modal id="draft-delete" defaultOpen role="alertdialog" labelledBy="h-draft-delete" describedBy="d-draft-delete" onClose={close}>
          <h2 className="t-lg" id="h-draft-delete">
            임시저장을 지울까요?
          </h2>
          <p className="t-sm" id="d-draft-delete">{`'${titleOf(asked)}'의 임시저장을 지웁니다. 되돌릴 수 없습니다.`}</p>
          {remove.isError ? (
            <p className="error-msg" role="alert">
              {problemMessage(remove.error, '지우지 못했습니다. 다시 눌러 주세요')}
            </p>
          ) : null}
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-outline" type="button" data-modal-close>
              취소
            </button>
            <button className="btn btn-danger" type="button" aria-busy={remove.isPending || undefined} disabled={remove.isPending} onClick={() => remove.mutate(asked.draftId)}>
              삭제
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
