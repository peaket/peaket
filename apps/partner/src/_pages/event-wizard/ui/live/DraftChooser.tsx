'use client';
// 다른 때 쓰던 초안이 이 브라우저에 있으면 무엇을 이어서 할지 고르게 한다(ADR-0607 결정 5). 저절로 고르지 않는다.
import type { DraftRecord } from '@/features/partner-draft';
import { unpackDraft } from '../../model/form';

const SAVED_AT = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const titleOf = (r: DraftRecord): string => unpackDraft(r.wizard)?.title.trim() || '이름 없는 공연';

interface DraftChooserProps {
  records: readonly DraftRecord[];
  /** 다른 탭이 쥐고 있어 열지 못한 초안 */
  inUse: string | null;
  onResume: (record: DraftRecord) => void;
  onDiscard: (record: DraftRecord) => void;
  onNew: () => void;
}

export function DraftChooser({ records, inUse, onResume, onDiscard, onNew }: DraftChooserProps) {
  return (
    <section className="card pad-lg col max-md:hidden" style={{ gap: 16 }} aria-labelledby="h-drafts">
      <h2 id="h-drafts">저장하지 않은 작업이 있습니다</h2>
      <p className="t-sm muted">이 브라우저에 자동 저장된 내용입니다. 마지막 저장 뒤 7일이 지나면 지워집니다.</p>
      <ul className="col" style={{ gap: 10 }}>
        {records.map((r) => (
          <li key={r.draftId} className="card-flat row wrap" style={{ gap: 10 }}>
            <div className="col grow" style={{ gap: 2 }}>
              <span className="fw-b">{titleOf(r)}</span>
              <span className="t-xs muted">{`${SAVED_AT.format(r.savedAt)}에 저장`}</span>
              {inUse === r.draftId ? (
                <span className="error-msg" role="alert">
                  <i className="ic ic-alert-circle" aria-hidden="true" />
                  다른 탭에서 쓰고 있는 초안입니다. 그 탭을 닫은 뒤 다시 눌러 주세요
                </span>
              ) : null}
            </div>
            <button className="btn btn-primary btn-sm" type="button" aria-label={`${titleOf(r)} 이어서 하기`} onClick={() => onResume(r)}>
              이어서 하기
            </button>
            <button className="btn btn-outline btn-sm" type="button" aria-label={`${titleOf(r)} 버리기`} onClick={() => onDiscard(r)}>
              버리기
            </button>
          </li>
        ))}
      </ul>
      <button className="btn btn-secondary" type="button" style={{ alignSelf: 'flex-start' }} onClick={onNew}>
        새 공연 등록
      </button>
    </section>
  );
}
