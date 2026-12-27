// 홈 구성 게시: 마지막 저장, 게시할 개수, 사유, 게시 단추(d5 §7.16). 게시할 수 없는 까닭은 단추에 이어 읽힌다.
import { homeLayoutInputOf, type HomeLayoutView, type HomeStatus } from '../../model/home-layout';

/** 게시 사유의 글자 수 상한 */
const REASON_MAX = 500;

const countOf = (items: readonly { status: HomeStatus }[], status: HomeStatus): number => items.filter((item) => item.status === status).length;

/** 게시할 수 없는 까닭. 게시할 수 있으면 null */
function publishBlockReason(view: HomeLayoutView, reason: string): string | null {
  if (homeLayoutInputOf(view, { reason })) return null;
  return reason.trim() ? '표에 저장할 수 없는 값이 있습니다. 노출 안 됨 까닭을 확인해 주세요' : '게시 사유를 적어 주세요';
}

interface HomePublishFormProps {
  view: HomeLayoutView;
  reason: string;
  onReason: (reason: string) => void;
  onPublish: () => void;
  busy: boolean;
}

export function HomePublishForm({ view, reason, onReason, onPublish, busy }: HomePublishFormProps) {
  const blockReason = publishBlockReason(view, reason);
  return (
    <section className="widget" aria-labelledby="h-hpub">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-hpub">
          게시
        </h2>
      </div>
      <div className="widget-body" style={{ padding: 14, display: 'grid', gap: 10 }}>
        <dl className="kv" style={{ fontSize: 13 }}>
          <dt>마지막 저장</dt>
          <dd>
            {view.updatedBy ?? '—'} · {view.updatedAt?.slice(0, 10) ?? '—'}
          </dd>
          <dt>게시할 배너</dt>
          <dd>
            {countOf(view.banners, '게시 중')} · 예정 {countOf(view.banners, '예정')}
          </dd>
          <dt>게시할 테마</dt>
          <dd>
            {countOf(view.themes, '게시 중')} · 예정 {countOf(view.themes, '예정')}
          </dd>
        </dl>
        <label className="field">
          <span className="label">게시 사유 (필수)</span>
          <textarea className="textarea" name="home-reason" value={reason} maxLength={REASON_MAX} onChange={(e) => onReason(e.target.value)} aria-describedby="home-publish-why" />
        </label>
        <p className="hint" id="home-publish-why">
          {blockReason ?? '게시하면 1분 안에 홈에 반영됩니다 [가정]. 게시와 변경은 감사 로그에 남습니다.'}
        </p>
        <button
          className="btn btn-primary btn-block"
          type="button"
          aria-disabled={blockReason ? 'true' : undefined}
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
