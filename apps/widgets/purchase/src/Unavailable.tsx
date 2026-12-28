// 값을 받지 못한 위젯 카드 둘과 불러오는 중 자리. 다른 위젯은 그대로 그린다.
import { DetailLink } from './common';

interface FailedProps {
  title: string;
  detailHref: string | undefined;
  heading: string;
  text: string;
  onRetry(): void;
}

function Failed({ title, detailHref, heading, text, onRetry }: FailedProps) {
  return (
    <section className="widget is-error" role="region" aria-label={title}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b">{title}</h2>
        <div className="actions" style={{ gap: 12 }}>
          <span className="slo slo-stale">받지 못함</span>
          {detailHref ? <DetailLink href={detailHref} title={title} /> : null}
        </div>
      </div>
      <div className="widget-body grow" style={{ alignItems: 'flex-start', gap: 8 }}>
        <div className="col" role="alert" style={{ alignItems: 'flex-start', gap: 8 }}>
          <strong className="t-sm">{heading}</strong>
          <p className="t-xs muted">{text}</p>
          <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
        </div>
      </div>
    </section>
  );
}

/** 서버는 답했지만 지표 창고가 값을 주지 않았다(error source-unavailable) */
export function Unavailable({ at, ...props }: Omit<FailedProps, 'heading' | 'text'> & { at: string }) {
  const kst = new Date(at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
  return <Failed {...props} heading="지표를 받지 못했습니다" text={`다른 위젯은 그대로 갱신됩니다. 마지막 시도 ${kst} KST`} />;
}

/** 첫 값을 부르다 실패했다 */
export function LoadFailed(props: Omit<FailedProps, 'heading' | 'text'>) {
  return <Failed {...props} heading="값을 불러오지 못했습니다" text="잠시 뒤 다시 시도해 주세요. 새 값이 오면 저절로 보입니다." />;
}

/** 첫 값을 받기 전(위젯 조회 응답 전) */
export function Loading({ title }: { title: string }) {
  return (
    <section className="widget" role="region" aria-label={title} aria-busy="true">
      <div className="widget-head">
        <h2 className="t-sm fw-b">{title}</h2>
      </div>
      <div className="widget-body grow" style={{ gap: 10 }}>
        <span className="sr-only">불러오는 중</span>
        <span className="skel" style={{ height: 14, width: '40%' }} />
        <span className="skel" style={{ height: 34, width: '55%' }} />
        <span className="skel" style={{ height: 14, width: '80%' }} />
      </div>
    </section>
  );
}
