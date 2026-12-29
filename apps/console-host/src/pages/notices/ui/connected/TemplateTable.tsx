// 대기실 공지 템플릿 표(SCR-068, d5 §7.16). 검토 중 템플릿은 명령 7에서 고를 수 없다.
// 승인은 commander만 하고 재인증은 부르는 쪽(ConnectedPage)이 맡는다. 단추는 보이기만 막고 요청은 부르는 쪽이 막는다.
import { Link } from 'react-router';
import { showLobbyNoticeHref } from '@/entities/command';
import { countText } from '@/shared/lib/count';
import { kstDate } from '@/shared/lib/kst';
import type { NoticeRole } from '../../model/notices';
import type { TemplateRow } from '../../model/use-notice-templates';
import { TemplateTexts } from './TemplateTexts';

export function TemplateTable({
  role,
  items,
  known = true,
  onEdit,
  onNew,
  onApprove,
  busy,
}: {
  role: NoticeRole;
  items: TemplateRow[];
  /** 거짓이면 목록을 아직 받지 못했다('없음'이 아니다) */
  known?: boolean;
  onEdit: (row: TemplateRow) => void;
  onNew: () => void;
  onApprove: (row: TemplateRow) => void;
  busy: boolean;
}) {
  const canEdit = role !== 'viewer';
  const canApprove = role === 'commander';
  return (
    <section className="widget" aria-labelledby="h-tpl">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-tpl">
          대기실 공지 템플릿
        </h2>
        <span className="actions">
          {canEdit ? (
            <button className="btn btn-secondary btn-sm" type="button" onClick={onNew} disabled={busy}>
              새 템플릿 작성
            </button>
          ) : null}
        </span>
      </div>
      <div className="widget-body" style={{ padding: 12 }}>
        <div className="banner banner-info" role="note">
          <div className="banner-body">
            <span className="banner-title">문구를 미리 승인받아 두고, 필요할 때 공연 회차를 골라 띄웁니다</span>
            급할 때 잘못된 문구가 나가지 않게, 총괄 책임자가 승인한 문구만 띄울 수 있습니다. [회차에 띄우기]를 누르면 회차 하나 또는 전체 회차를 고릅니다. 지금은 기다리는 화면에 한국어 문구만 나갑니다.
          </div>
        </div>
        {/* 휴대폰 폭에서 표는 이 틀 안에서 가로로 밀린다. 화면 낭독기 전용 머리글(sr-only, absolute)이 틀 밖 문서 폭을 늘리지 않게 틀을 기준 상자로 둔다(F-03-5-close T17 ⑥) */}
        <div className="table-wrap table-scroll" style={{ position: 'relative' }}>
          <table className="table dense">
            <caption className="sr-only">대기실 공지 템플릿 {countText(known, items.length, '개')}</caption>
            <thead>
              <tr>
                <th scope="col">제목</th>
                <th scope="col">문구</th>
                <th scope="col">승인 상태</th>
                <th scope="col">마지막 사용</th>
                <th scope="col">
                  <span className="sr-only">작업</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted">
                    {known ? '템플릿이 없습니다. 운영자가 작성하고 총괄 책임자가 승인합니다.' : '템플릿 목록을 아직 받지 못했습니다.'}
                  </td>
                </tr>
              ) : null}
              {items.map((row) => {
                const approved = row.status === 'APPROVED';
                return (
                  <tr key={row.templateId}>
                    <td>
                      <strong className="fw-b">{row.title}</strong>
                      <span className="t-xs muted" style={{ display: 'block' }}>
                        {row.templateId}
                      </span>
                    </td>
                    <td className="notice-texts">
                      <TemplateTexts texts={row.texts} />
                    </td>
                    <td>
                      <span className={approved ? 'badge badge-success' : 'badge badge-warning'}>{approved ? '승인됨' : '검토 중'}</span>
                      {!approved ? (
                        <span className="t-xs muted" style={{ display: 'block' }}>
                          총괄 책임자 승인 대기
                        </span>
                      ) : null}
                    </td>
                    <td className="muted">{row.lastUsedAt ? kstDate(row.lastUsedAt) : '없음'}</td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        {approved && canEdit ? (
                          <Link className="btn btn-primary btn-sm" to={showLobbyNoticeHref(row.templateId)}>
                            회차에 띄우기
                          </Link>
                        ) : null}
                        {canEdit ? (
                          <button className="btn btn-ghost btn-sm" type="button" onClick={() => onEdit(row)} disabled={busy}>
                            편집
                          </button>
                        ) : null}
                        {!approved && role !== 'viewer' ? (
                          <button
                            className="btn btn-primary btn-sm"
                            type="button"
                            aria-disabled={canApprove ? undefined : 'true'}
                            aria-describedby={canApprove ? undefined : `tpl-approve-why-${row.templateId}`}
                            onClick={() => {
                              if (canApprove && !busy) onApprove(row);
                            }}
                          >
                            승인
                          </button>
                        ) : null}
                        {!approved && !canApprove ? (
                          <span className="t-xs muted" id={`tpl-approve-why-${row.templateId}`}>
                            템플릿 승인은 총괄 책임자만 할 수 있습니다
                          </span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
