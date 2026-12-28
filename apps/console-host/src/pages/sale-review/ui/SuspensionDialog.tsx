// SCR-048 판매 중지·재개 요청 창과 재인증(ADR-0123, d5 §7.9 ④). 열 때마다 새로 적는다.
import { useMemo, useState, type FormEvent } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { kstDateTime } from '@/shared/lib/kst';
import { Overlay } from '@/shared/ui/Overlay';
import { eventTimesText, suspensionText } from '../model/labels';
import { suspensionPastOpenTargets, suspensionReasonLabel, suspensionTargets, type SuspensionReasonCode } from '../model/sale-review';
import { useSuspensionRequest, type SuspensionKind, type SuspensionRequestInput } from '../model/use-suspension-request';

/** 판매 중지 사유 코드 넷(ADR-0123 결정 2, d5 §7.9 ④) */
const SUSPENSION_CODES: readonly SuspensionReasonCode[] = ['SELLER_IDENTITY', 'LEGAL_REQUEST', 'FRAUD_SUSPECTED', 'OTHER'];
const TITLES: Record<SuspensionKind, string> = { SALE_STOP: '판매 중지를 요청합니다', SALE_RESUME: '판매 재개를 요청합니다' };

export type SuspensionDialogProps = SuspensionRequestInput;

export function SuspensionDialog({ detail, kind, desk, onSent, onClose }: SuspensionDialogProps) {
  const { busy, write } = desk;
  const [code, setCode] = useState<SuspensionReasonCode>(kind === 'SALE_STOP' ? 'SELLER_IDENTITY' : 'OTHER');
  const [reason, setReason] = useState('');
  const { isPlanned, partlySent, request, problem, isReauthOpen, closeReauth, send } = useSuspensionRequest({ detail, kind, desk, onSent, onClose });
  const targets = suspensionTargets(detail);
  const pastOpen = useMemo(() => (kind === 'SALE_RESUME' ? suspensionPastOpenTargets(detail, Date.now()) : []), [detail, kind]);

  const close = () => {
    if (!busy) onClose();
  };
  const submitLabel = () => {
    if (busy) return '보내는 중…';
    return partlySent ? '남은 요청 이어서 보내기' : TITLES[kind];
  };

  return (
    <>
      <Overlay onClose={close}>
        <form
          className="dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sr-suspend-t"
          aria-describedby="sr-suspend-d"
          style={{ maxWidth: 520 }}
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            request(code, reason);
          }}
        >
          <h2 className="dialog-title" id="sr-suspend-t">
            {TITLES[kind]}
          </h2>
          <dl className="kv card-flat pad">
            <dt>공연</dt>
            <dd>{detail.title}</dd>
            <dt>{kind === 'SALE_STOP' ? '중지할 회차' : '다시 열 회차'}</dt>
            <dd>
              {targets.length === 0 ? '—' : null}
              {targets.map((e) => (
                <span key={e.eventId} style={{ display: 'block' }}>
                  {eventTimesText(e)}
                </span>
              ))}
            </dd>
            {kind === 'SALE_RESUME' && detail.suspension ? (
              <>
                <dt>판매 중지</dt>
                <dd>
                  {kstDateTime(detail.suspension.suspendedAt)}부터 · {suspensionText(detail.suspension)}
                </dd>
              </>
            ) : null}
          </dl>
          {kind === 'SALE_STOP' ? (
            <fieldset className="col" style={{ gap: 8, border: 0, margin: 0, padding: 0 }}>
              <legend className="label" style={{ marginBottom: 8 }}>사유 코드 (필수)</legend>
              <div className="row wrap" style={{ gap: '12px 20px' }}>
                {SUSPENSION_CODES.map((option, i) => (
                  <label className="check-row" key={option} htmlFor={`sr-suspend-code-${i}`}>
                    <input
                      className="rd"
                      id={`sr-suspend-code-${i}`}
                      type="radio"
                      name="sr-suspend-code"
                      checked={code === option}
                      disabled={busy || isPlanned}
                      onChange={() => setCode(option)}
                    />
                    {suspensionReasonLabel(option)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {kind === 'SALE_RESUME' && pastOpen.length > 0 ? (
            <div className="banner banner-warning" role="alert">
              <div className="banner-body">
                <span className="banner-title">오픈 시각이 지난 오픈 전 회차 {pastOpen.length}개는 열리지 않습니다. 파트너가 오픈 시각을 바꿔 다시 승인을 받아야 합니다</span>
                {pastOpen.map(eventTimesText).join(', ')}
              </div>
            </div>
          ) : null}
          <div className="field">
            <label className="label" htmlFor="sr-suspend-reason">사유 <span className="opt">(필수)</span></label>
            <textarea
              className="input"
              id="sr-suspend-reason"
              maxLength={1000}
              value={reason}
              disabled={busy || isPlanned}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
          <div className="banner banner-info" id="sr-suspend-d">
            <div className="banner-body">
              {kind === 'SALE_STOP'
                ? '사유는 파트너에게 보이는 판매 중지 안내와 감사 기록에 남습니다. 요청한 분이 아닌 commander가 운영 명령 화면에서 승인하면 공개와 새 판매가 멈춥니다. 승인 전까지 공개와 판매는 계속됩니다.'
                : '요청한 분이 아닌 commander가 운영 명령 화면에서 승인하면 다시 열리고, 보류한 정산 지급도 풀립니다.'}
              {partlySent ? ` 이미 ${partlySent.sent}/${partlySent.total}건을 보냈습니다. 남은 회차를 같은 요청으로 이어서 보냅니다.` : ''}
            </div>
          </div>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={close} disabled={busy}>닫기</button>
            <button
              className={kind === 'SALE_STOP' ? 'btn btn-danger' : 'btn btn-primary'}
              type="submit"
              disabled={busy || !write}
            >
              {submitLabel()}
            </button>
          </div>
        </form>
      </Overlay>

      <ReauthDialog
        open={isReauthOpen}
        act="OPS_COMMAND"
        title={kind === 'SALE_RESUME' ? '판매 재개 요청 전에 다시 인증합니다' : '판매 중지 요청 전에 다시 인증합니다'}
        description="판매 중지·재개는 되돌리기 어려운 명령이라 보내기 직전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다."
        onDone={(token) => void send(token)}
        onClose={closeReauth}
      />
    </>
  );
}
