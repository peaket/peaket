// 파트너 긴급 공지를 보내기 전의 확인 창(ADR-0518 결정 9, d5 §7.16). 메일은 되돌릴 수 없어 대상과 채널을 보이고 한 번 묻는다.
import { EventName } from '@/features/event-picker';
import { Overlay } from '@/shared/ui/Overlay';
import { PARTNER_CHANNEL_LABEL, PARTNER_TARGET_LABEL, partnerTitleWithPhase, type PartnerDraft } from '../../model/notices';

export function PartnerSendDialog({ draft, busy, error, onConfirm, onClose }: { draft: PartnerDraft; busy: boolean; error?: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="pn-send-h" aria-describedby="pn-send-d" style={{ maxWidth: 480 }}>
        <h2 className="dialog-title" id="pn-send-h">
          이 공지를 파트너에게 보낼까요?
        </h2>
        <div className="col" id="pn-send-d" style={{ gap: 10 }}>
          <dl className="col t-sm" style={{ gap: 6 }}>
            <Row label="대상">
              {PARTNER_TARGET_LABEL[draft.targetKind]}
              {draft.targetKind === 'EVENT' && draft.eventId ? (
                <>
                  {' '}
                  · <EventName eventId={draft.eventId} />
                </>
              ) : null}
            </Row>
            <Row label="채널">{draft.channels.map((c) => PARTNER_CHANNEL_LABEL[c]).join(' · ')}</Row>
            <Row label="제목">{partnerTitleWithPhase(draft.phase, draft.title.trim())}</Row>
          </dl>
          <p className="t-sm muted">보낸 뒤에는 고치거나 거둘 수 없습니다. 파트너 콘솔 알림함에도 남습니다.</p>
        </div>
        {error ? (
          <p className="error-msg" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="button" aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={busy ? undefined : onConfirm}>
            {busy ? '보내는 중' : '보내기'}
          </button>
        </div>
      </section>
    </Overlay>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
      <dt className="muted" style={{ flex: 'none' }}>
        {label}
      </dt>
      <dd style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{children}</dd>
    </div>
  );
}
