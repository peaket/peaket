'use client';
// 계정에 임시저장한 초안을 여는 길에서 사람에게 묻거나 알릴 것(ADR-0607 결정 5).
import Link from 'next/link';
import { savedAtText, type NewDraft, type NewDraftStart } from '@/features/partner-draft';
import { routes } from '@/shared/config/routes';

type Comparing = Extract<NewDraftStart, { status: 'comparing' }>;

/** 이 브라우저에만 있는 변경과 계정의 내용이 다를 때 고르게 한다. 어느 쪽이 최신인지 단정하지 않는다 */
export function AccountDraftChoice({ start, chooseLocal, chooseAccount }: Pick<NewDraft, 'chooseLocal' | 'chooseAccount'> & { start: Comparing }) {
  const { local, account, isInUse } = start;
  const hasServerMoved = local.account?.version !== account.version;
  return (
    <section className="card pad-lg col max-md:hidden" style={{ gap: 16 }} aria-labelledby="h-compare">
      <h2 id="h-compare">어느 내용으로 이어서 할까요?</h2>
      <p className="t-sm muted">{hasServerMoved ? '이 브라우저의 내용과 계정에 임시저장한 내용이 서로 다릅니다.' : '이 브라우저에 계정에 저장하지 않은 변경이 있습니다.'}</p>
      {isInUse ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          다른 탭에서 쓰고 있는 초안입니다. 그 탭을 닫은 뒤 다시 눌러 주세요
        </span>
      ) : null}
      <div className="card-flat row wrap" style={{ gap: 10 }}>
        <div className="col grow" style={{ gap: 2 }}>
          <span className="fw-b">이 브라우저의 내용</span>
          <span className="t-xs muted">{`${savedAtText(local.savedAt)}에 자동 저장`}</span>
        </div>
        <button className="btn btn-primary btn-sm" type="button" onClick={chooseLocal}>
          이 브라우저의 내용으로
        </button>
      </div>
      <div className="card-flat row wrap" style={{ gap: 10 }}>
        <div className="col grow" style={{ gap: 2 }}>
          <span className="fw-b">계정에 저장한 내용</span>
          <span className="t-xs muted">{`${savedAtText(account.updatedAt)}에 임시저장. 고르면 이 브라우저의 변경은 지워집니다`}</span>
        </div>
        <button className="btn btn-outline btn-sm" type="button" onClick={chooseAccount}>
          계정에 저장한 내용으로
        </button>
      </div>
    </section>
  );
}

interface DraftUnavailableProps {
  isMissing: boolean;
  onRetry: () => void;
  onNew: () => void;
}

export function DraftUnavailable({ isMissing, onRetry, onNew }: DraftUnavailableProps) {
  return (
    <section className="card state max-md:hidden" role="alert">
      <h2 className="t-lg">{isMissing ? '이 임시저장은 지워졌습니다' : '임시저장을 불러오지 못했습니다'}</h2>
      <p className="t-sm muted">{isMissing ? '등록을 마쳤거나 다른 곳에서 지운 초안입니다.' : '잠시 뒤 다시 시도해 주세요.'}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        {isMissing ? null : (
          <button className="btn btn-primary" type="button" onClick={onRetry}>
            다시 시도
          </button>
        )}
        <button className="btn btn-outline" type="button" onClick={onNew}>
          새 공연 등록
        </button>
        <Link className="btn btn-outline" href={routes.events()}>
          공연 관리로
        </Link>
      </div>
    </section>
  );
}
