// 파트너 긴급 공지 작성·발송 이력(SCR-068, d5 §7.16, POL-022). operator가 1인으로 보내고 감사 로그에 남는다.
import { useState } from 'react';
import { EventField, EventName } from '@/features/event-picker';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import {
  PARTNER_BODY_MAX,
  PARTNER_CHANNEL_LABEL,
  PARTNER_PHASE_PREFIX,
  PARTNER_TARGET_LABEL,
  PARTNER_TITLE_MAX,
  partnerDeliveryText,
  partnerIssue,
  partnerTitleWithPhase,
  type NoticeLayout,
  type NoticeRole,
  type PartnerChannel,
  type PartnerDraft,
  type PartnerPhase,
  type PartnerRow,
} from '../../model/notices';
import { PartnerSendDialog } from './PartnerSendDialog';

/** 이력의 대상: 모든 파트너, 또는 그 회차의 파트너 */
function NoticeTarget({ row }: { row: PartnerRow }) {
  if (row.targetKind === 'EVENT' && row.eventId) return <EventName eventId={row.eventId} />;
  return PARTNER_TARGET_LABEL[row.targetKind];
}

export function PartnerNoticePanel({
  role,
  layout,
  draft,
  onChange,
  onSend,
  history,
  known = true,
  busy,
  error,
}: {
  role: NoticeRole;
  layout: NoticeLayout;
  draft: PartnerDraft;
  onChange: (draft: PartnerDraft) => void;
  /** 확인 창에서 보내기를 눌렀다. 보냈으면 true */
  onSend: () => Promise<boolean>;
  history: PartnerRow[];
  /** 거짓이면 발송 이력을 아직 받지 못했다('없음'이 아니다) */
  known?: boolean;
  busy: boolean;
  error?: string | null;
}) {
  const phone = layout === 'phone';
  const issue = partnerIssue(draft);
  const [isAsking, setIsAsking] = useState(false);
  const confirmSend = async () => {
    if (await onSend()) setIsAsking(false);
  };
  const set = (patch: Partial<PartnerDraft>) => onChange({ ...draft, ...patch });
  const toggleChannel = (channel: PartnerChannel, on: boolean) =>
    set({ channels: on ? [...new Set([...draft.channels, channel])] : draft.channels.filter((c) => c !== channel) });

  return (
    <div className="col" style={{ gap: 16 }}>
      {phone ? <PhoneScopeCard title="파트너 긴급 공지 보내기" /> : null}
      {phone || role === 'viewer' ? null : (
        <section className="widget" aria-labelledby="h-pn">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-pn">
              파트너 긴급 공지
            </h2>
            <span className="t-xs muted">한 사람이 보내고 감사 로그에 남습니다</span>
          </div>
          <div className="widget-body" style={{ padding: 16, display: 'grid', gap: 12 }}>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <div className="field">
                <label className="label" htmlFor="pn-target">
                  대상
                </label>
                <select id="pn-target" name="partner-target" className="input input-sm" value={draft.targetKind} onChange={(e) => set({ targetKind: e.target.value as 'ALL' | 'EVENT' })}>
                  <option value="ALL">{PARTNER_TARGET_LABEL.ALL}</option>
                  <option value="EVENT">{PARTNER_TARGET_LABEL.EVENT}</option>
                </select>
              </div>
              {draft.targetKind === 'EVENT' ? <EventField value={draft.eventId ?? ''} onChange={(eventId) => set({ eventId })} isDisabled={busy} /> : null}
              <div className="field">
                <label className="label" htmlFor="pn-phase">
                  말머리
                </label>
                <select id="pn-phase" name="partner-phase" className="input input-sm" value={draft.phase} onChange={(e) => set({ phase: e.target.value as PartnerPhase })}>
                  {(['OCCURRED', 'ONGOING', 'RESOLVED'] as const).map((phase) => (
                    <option key={phase} value={phase}>
                      {PARTNER_PHASE_PREFIX[phase]} {phase === 'OCCURRED' ? '발생' : phase === 'ONGOING' ? '진행' : '해결'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label className="label" htmlFor="pn-title">
                제목 (말머리 뒤, 최대 {PARTNER_TITLE_MAX}자)
              </label>
              <input id="pn-title" name="partner-title" className="input input-sm" type="text" value={draft.title} maxLength={PARTNER_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} />
            </div>
            <div className="field">
              <label className="label" htmlFor="pn-body">
                본문 (최대 {PARTNER_BODY_MAX}자)
              </label>
              <textarea id="pn-body" name="partner-body" className="textarea" value={draft.body} maxLength={PARTNER_BODY_MAX} onChange={(e) => set({ body: e.target.value })} />
              <span className="hint">무슨 일 → 언제부터·지금 상태 → 파트너 영향과 할 일 → 다음 안내 시각 순서로 씁니다.</span>
            </div>
            <fieldset className="field">
              <legend className="label">채널</legend>
              <label className="row" style={{ gap: 6 }}>
                <input className="cb" type="checkbox" name="channel-console" checked={draft.channels.includes('CONSOLE_POPUP')} onChange={(e) => toggleChannel('CONSOLE_POPUP', e.target.checked)} />
                {PARTNER_CHANNEL_LABEL.CONSOLE_POPUP}
              </label>
              <label className="row" style={{ gap: 6 }}>
                <input className="cb" type="checkbox" name="channel-email" checked={draft.channels.includes('EMAIL')} onChange={(e) => toggleChannel('EMAIL', e.target.checked)} />
                {PARTNER_CHANNEL_LABEL.EMAIL}
              </label>
              <span className="hint">고른 채널과 상관없이 파트너 콘솔 알림함에는 남습니다.</span>
            </fieldset>
            {issue ? (
              <p className="hint" role="status">
                {issue}
              </p>
            ) : null}
            {error && !isAsking ? (
              <p className="error-msg" role="alert">
                {error}
              </p>
            ) : null}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary"
                type="button"
                aria-disabled={issue ? 'true' : undefined}
                onClick={() => {
                  if (!issue && !busy) setIsAsking(true);
                }}
              >
                보내기
              </button>
            </div>
            {isAsking ? <PartnerSendDialog draft={draft} busy={busy} error={error} onConfirm={() => void confirmSend()} onClose={() => setIsAsking(false)} /> : null}
          </div>
        </section>
      )}
      {phone || role === 'viewer' ? null : (
        <section className="widget" aria-labelledby="h-pn-history">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-pn-history">
              발송 이력
            </h2>
          </div>
          <div className="widget-body" style={{ padding: 12 }}>
            <div className="table-wrap table-scroll">
              <table className="table dense">
                <caption className="sr-only">파트너 긴급 공지 발송 이력 {countText(known, history.length)}</caption>
                <thead>
                  <tr>
                    <th scope="col">대상</th>
                    <th scope="col">말머리</th>
                    <th scope="col">제목</th>
                    <th scope="col">채널</th>
                    <th scope="col">보낸 시각</th>
                    <th scope="col">전달</th>
                  </tr>
                </thead>
                <tbody>
                  {history.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted">
                        {known ? '보낸 공지가 없습니다.' : '발송 이력을 아직 받지 못했습니다.'}
                      </td>
                    </tr>
                  ) : null}
                  {history.map((row) => (
                    <tr key={row.noticeId}>
                      <td>
                        <NoticeTarget row={row} />
                      </td>
                      <td>{PARTNER_PHASE_PREFIX[row.phase]}</td>
                      <td>
                        <strong className="fw-b">{row.title}</strong>
                        <span className="t-xs muted" style={{ display: 'block' }}>
                          {row.body}
                        </span>
                      </td>
                      <td>{row.channels.map((c) => PARTNER_CHANNEL_LABEL[c]).join(' · ')}</td>
                      <td className="muted">{kstDateTime(row.sentAt)}</td>
                      <td>{partnerDeliveryText(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
      {phone ? (
        <section className="widget" aria-labelledby="h-pn">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-pn">
              발송 이력
            </h2>
          </div>
          <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 8 }}>
            {history.length === 0 ? <p className="muted">{known ? '보낸 공지가 없습니다.' : '발송 이력을 아직 받지 못했습니다.'}</p> : null}
            {history.map((row) => (
              <article key={row.noticeId} className="col" style={{ gap: 2 }}>
                <span className="t-sm fw-b">{partnerTitleWithPhase(row.phase, row.title)}</span>
                <span className="t-xs muted">{row.body}</span>
                <span className="t-xs muted">
                  <NoticeTarget row={row} /> · {kstDateTime(row.sentAt)} · {partnerDeliveryText(row)}
                </span>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
