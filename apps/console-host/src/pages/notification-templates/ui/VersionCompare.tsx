// SCR-073 ④ 이전 판과 비교. 앞 판의 상세를 읽어 본문과 문자 대체를 줄마다 견준다. 버튼 이름은 응답에 없어 견주지 못한다.
import { useQuery } from '@tanstack/react-query';
import type { OpsNotificationTemplateDetail } from '@peaket/api-client/model';
import { changedLineCount, diffLines, type DiffLine } from '../model/body-diff';
import { templateQuery } from '../model/template-queries';

export function VersionCompare({ detail, previousId }: { detail: OpsNotificationTemplateDetail; previousId: string }) {
  const { data: previous, isError, refetch } = useQuery({ ...templateQuery(previousId) });
  if (!previous) {
    if (!isError) return <p className="t-sm muted" role="status">앞 버전을 불러오는 중…</p>;
    return (
      <div className="row wrap" role="alert" style={{ gap: 8 }}>
        <p className="t-sm">앞 버전을 불러오지 못했습니다.</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>
          다시 시도
        </button>
      </div>
    );
  }
  const body = diffLines(previous.body, detail.body);
  const fallback = diffLines(previous.fallbackBody, detail.fallbackBody);
  const changed = changedLineCount(body) + changedLineCount(fallback);
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>
        v{previous.version} → v{detail.version} {changed === 0 ? '본문과 문자 대체가 같습니다' : `바뀐 줄 ${changed}`}
      </summary>
      <div className="col" style={{ gap: 12, marginTop: 10 }}>
        <Diff title="본문" lines={body} />
        <Diff title="문자 대체" lines={fallback} />
      </div>
    </details>
  );
}

const MARK: Readonly<Record<DiffLine['kind'], string>> = { same: '', removed: '지운 줄', added: '더한 줄' };

function Diff({ title, lines }: { title: string; lines: readonly DiffLine[] }) {
  return (
    <section className="col" style={{ gap: 4 }} aria-label={`${title} 비교`}>
      <h3 className="t-xs fw-b">{title}</h3>
      <ul className="col" style={{ gap: 2 }}>
        {lines.map((l, i) => (
          <li key={i} className={`tpl-diff is-${l.kind}`}>
            <span className="t-xs muted">{MARK[l.kind]}</span>
            <span>{l.text || ' '}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
