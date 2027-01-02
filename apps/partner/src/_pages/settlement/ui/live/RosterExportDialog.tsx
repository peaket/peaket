'use client';
// SCR-027 예매자 명단 내려받기 창: 형식, 사유, 다시 인증
import { ProgressBar } from '@peaket/ds/ProgressBar';
import { Modal } from '@/shared/ui/Modal';
import { ROSTER_FORMATS, type RosterExport } from '../../model/use-roster-export';

export function RosterExportDialog({ eventName, form }: { eventName: string; form: RosterExport }) {
  const { close, reason, setReason, format, setFormat, password, setPassword, code, setCode, isSending, percent, error, doExport } = form;
  return (
    <Modal id="roster-dl-live" defaultOpen labelledBy="dl-t" describedBy="dl-d" maxWidth={520} sheetOnMobile={false} persistent={isSending} onClose={close}>
      <h2 className="dialog-title" id="dl-t">
        예매자 명단 내려받기
      </h2>
      <p className="t-sm muted" id="dl-d">
        {eventName} · 동의 범위 항목만 담습니다. 다운로드 사유는 접속기록에 남습니다.
      </p>
      {error ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{error}</div>
        </div>
      ) : null}
      <fieldset className="col" role="radiogroup" aria-labelledby="dl-fmt-l">
        <legend className="label" id="dl-fmt-l" style={{ marginBottom: 10 }}>
          파일 형식 (필수)
        </legend>
        <div className="row" style={{ gap: 24 }}>
          {ROSTER_FORMATS.map((f) => (
            <label key={f} className="check-row">
              <input className="rd" type="radio" name="dl-fmt" checked={format === f} onChange={() => setFormat(f)} />
              {f}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="dl-reason">
          다운로드 사유 (필수)
        </label>
        <textarea
          className="textarea"
          id="dl-reason"
          style={{ minHeight: 96 }}
          placeholder="예: 현장 명단 대조(동문 입장 확인용)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
        <span className="hint">사유와 내려받은 건수는 접속기록에 남고 다운로드 이력에서 볼 수 있습니다.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="dl-pw">
          비밀번호 (필수)
        </label>
        <input className="input" id="dl-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor="dl-code">
          인증 앱 코드 (필수)
        </label>
        <input className="input" id="dl-code" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="000 000" value={code} onChange={(e) => setCode(e.target.value)} />
        <span className="hint">내려받기 전에 등록한 패스키로 한 번 더 확인합니다.</span>
      </div>
      {isSending ? <ProgressBar label="명단을 내려받는 중입니다" {...(percent === null ? {} : { value: percent, valueText: `${percent}%` })} /> : null}
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={isSending} onClick={close}>
          닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={isSending} onClick={doExport}>
          {isSending ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-download" aria-hidden="true" />}
          명단 내려받기
        </button>
      </div>
    </Modal>
  );
}
