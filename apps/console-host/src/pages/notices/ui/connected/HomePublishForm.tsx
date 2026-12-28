// 홈 구성 게시: 마지막 저장, 게시할 개수, 사유, 게시 단추(d5 §7.16). 게시할 수 없는 까닭은 어느 줄인지와 함께 단추에 이어 읽힌다.
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { firstLayoutIssue, homeLayoutInputOf, type HomeLayoutView, type HomeStatus } from '../../model/home-layout';
import type { HomeApproval } from '../../model/home-layout-edit';

/** 게시 사유의 글자 수 상한 */
const REASON_MAX = 500;

const countOf = (items: readonly { status: HomeStatus }[], status: HomeStatus): number => items.filter((item) => item.status === status).length;

/** 게시할 수 없는 까닭. 게시할 수 있으면 null */
function publishBlockReason(view: HomeLayoutView, reason: string, approval: HomeApproval | undefined): string | null {
  const issue = approval ? firstLayoutIssue(view, { nowMs: Date.now(), ...approval }) : null;
  if (issue) return issue;
  if (!reason.trim()) return '게시 사유를 적어 주세요';
  return homeLayoutInputOf(view, { reason }) ? null : '표에 저장할 수 없는 값이 있습니다. 노출 안 됨 까닭을 확인해 주세요';
}

interface HomePublishFormProps {
  view: HomeLayoutView;
  approval?: HomeApproval;
  reason: string;
  onReason: (reason: string) => void;
  onPublish: () => void;
  busy: boolean;
}

export function HomePublishForm({ view, approval, reason, onReason, onPublish, busy }: HomePublishFormProps) {
  const blockReason = publishBlockReason(view, reason, approval);
  return (
    <section className="widget" aria-labelledby="h-hpub">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-hpub">
          게시
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        <dl className="kv" style={{ fontSize: 13 }}>
          <dt>마지막 저장</dt>
          <dd>
            {view.updatedAt ? (
              <>
                <StaffName accountId={view.updatedBy} /> · {kstDateTime(view.updatedAt)}
              </>
            ) : (
              '아직 저장한 적이 없습니다'
            )}
          </dd>
          <dt>배너</dt>
          <dd>
            게시 중 {countOf(view.banners, '게시 중')} · 예정 {countOf(view.banners, '예정')}
          </dd>
          <dt>테마</dt>
          <dd>
            게시 중 {countOf(view.themes, '게시 중')} · 예정 {countOf(view.themes, '예정')}
          </dd>
        </dl>
        <label className="field">
          <span className="label">게시 사유 (필수)</span>
          <textarea className="textarea" name="home-reason" value={reason} maxLength={REASON_MAX} onChange={(e) => onReason(e.target.value)} aria-describedby="home-publish-why" />
        </label>
        <p className="hint" id="home-publish-why">
          {blockReason ?? '게시하면 1분 안에 홈에 반영됩니다. 게시와 변경은 감사 로그에 남습니다.'}
        </p>
        <button
          className="btn btn-primary btn-block"
          type="button"
          aria-disabled={blockReason ? 'true' : undefined}
          aria-busy={busy || undefined}
          aria-describedby="home-publish-why"
          onClick={() => {
            if (!blockReason && !busy) onPublish();
          }}
        >
          홈에 게시하기
        </button>
      </div>
    </section>
  );
}
