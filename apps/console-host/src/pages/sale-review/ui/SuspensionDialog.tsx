// SCR-048 판매 중지·재개 요청 창과 재인증(ADR-0123, d5 §7.9 ④). 열 때마다 새로 적는다.
import { useMemo, useState } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { Overlay } from '@/shared/ui/Overlay';
import { formatKst, saleSuspensionIssues, suspensionPastOpenTargets, suspensionReasonLabel, suspensionTargets, type SuspensionReasonCode } from '../model/sale-review';
import { useSuspensionRequest, type SuspensionKind, type SuspensionRequestInput } from '../model/use-suspension-request';

/** 판매 중지 사유 코드 넷(ADR-0123 결정 2, d5 §7.9 ④) */
const SUSPENSION_CODES: readonly SuspensionReasonCode[] = ['SELLER_IDENTITY', 'LEGAL_REQUEST', 'FRAUD_SUSPECTED', 'OTHER'];
const TITLES: Record<SuspensionKind, string> = { SALE_STOP: '판매 중지를 요청합니다', SALE_RESUME: '판매 재개를 요청합니다' };

export type SuspensionDialogProps = SuspensionRequestInput;

export function SuspensionDialog({ detail, kind, desk, onSent, onClose }: SuspensionDialogProps) {
  const { busy, write } = desk;
  const [code, setCode] = useState<SuspensionReasonCode>(kind === 'SALE_STOP' ? 'SELLER_IDENTITY' : 'OTHER');
  const [reason, setReason] = useState('');
  const { isPlanned, partlySent, request, isReauthOpen, closeReauth, send } = useSuspensionRequest({ detail, kind, desk, onSent, onClose });
  const issues = saleSuspensionIssues(detail, kind, reason);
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
        <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-suspend-t" aria-describedby="sr-suspend-d" style={{ maxWidth: 520 }}>
          <h2 className="dialog-title" id="sr-suspend-t">
            {TITLES[kind]}
          </h2>
          <dl className="kv card-flat pad">
            <dt>공연</dt>
            <dd>{detail.title}</dd>
            <dt>{kind === 'SALE_STOP' ? '중지할 회차' : '다시 열 회차'}</dt>
            <dd>{targets.length === 0 ? '—' : targets.map((e) => formatKst(e.openAt)).join(', ')}</dd>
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
                <span className="banner-title">오픈 시각이 지난 회차 {pastOpen.length}개는 서버가 열지 않을 수 있습니다</span>
                {pastOpen.map((e) => formatKst(e.openAt)).join(', ')} · 파트너가 오픈 시각을 바꿔 다시 승인을 받아야 합니다.
              </div>
            </div>
          ) : null}
          <div className="field">
            <label className="label" htmlFor="sr-suspend-reason">사유 <span className="opt">(필수)</span></label>
            <textarea
              className={`input${reason.trim() === '' ? ' is-error' : ''}`}
              id="sr-suspend-reason"
              maxLength={1000}
              value={reason}
              disabled={busy || isPlanned}
              onChange={(e) => setReason(e.target.value)}
            />
            {reason.trim() === '' ? <span className="error-msg" role="alert">사유를 적어 주세요</span> : null}
          </div>
          <div className="banner banner-info" id="sr-suspend-d">
            <div className="banner-body">
              사유는 파트너에게 보이는 판매 중지 안내와 감사 로그에 남습니다. 요청자가 아닌 commander가 승인 업무에서 승인하면 실행됩니다. 승인 전까지 공개와 판매는 계속됩니다.
              {partlySent ? ` 이미 ${partlySent.sent}/${partlySent.total}건을 보냈습니다. 남은 회차는 같은 참조로 이어서 보냅니다.` : ''}
            </div>
          </div>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={close} disabled={busy}>닫기</button>
            <button
              className={kind === 'SALE_STOP' ? 'btn btn-danger' : 'btn btn-primary'}
              type="button"
              disabled={busy || issues.length > 0 || !write}
              onClick={() => request(code, reason)}
            >
              {submitLabel()}
            </button>
          </div>
        </div>
      </Overlay>

      <ReauthDialog
        open={isReauthOpen}
        act="OPS_COMMAND"
        title={kind === 'SALE_RESUME' ? '판매 재개 요청 전에 다시 인증합니다' : '판매 중지 요청 전에 다시 인증합니다'}
        description="판매 중지·재개는 위험 운영 명령이라 실행 직전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다(5분 재인증 토큰)."
        onDone={(token) => void send(token)}
        onClose={closeReauth}
      />
    </>
  );
}
