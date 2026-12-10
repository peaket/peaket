// SCR-073 새 판 등록 대화상자(openapi createOpsNotificationTemplate). 코드에 있는 판만 201이 된다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { createIssue, LOCALES, LOCALE_LABEL } from '../model/notification-templates';

export function CreateDialog({
  busy,
  problem,
  onCreate,
  onClose,
}: {
  busy: boolean;
  problem: string | null;
  onCreate: (draft: { kind: string; locale: 'ko' | 'en' | 'ja' | 'zh'; version: string }) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState({ kind: '', locale: 'ko' as 'ko' | 'en' | 'ja' | 'zh', version: '1' });
  const issue = createIssue(draft);
  const ready = issue === null && !busy;
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="nt-create-h" style={{ maxWidth: 520 }}>
        <h2 className="dialog-title" id="nt-create-h">
          새 판 등록
        </h2>
        <p className="t-sm">코드와 배포에 있는 판만 등록할 수 있습니다. 화면에서 문안을 쓰지 않습니다.</p>
        <label className="field" htmlFor="nt-create-kind">
          <span className="label">알림 종류(예 BOOKING_CONFIRMED)</span>
          <input
            className="input"
            id="nt-create-kind"
            name="notification-template-kind"
            type="text"
            maxLength={64}
            value={draft.kind}
            onChange={(e) => setDraft({ ...draft, kind: e.currentTarget.value })}
            autoFocus
          />
        </label>
        <label className="field" htmlFor="nt-create-locale">
          <span className="label">언어</span>
          <select className="input" id="nt-create-locale" value={draft.locale} onChange={(e) => setDraft({ ...draft, locale: e.currentTarget.value as 'ko' | 'en' | 'ja' | 'zh' })}>
            {LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {LOCALE_LABEL[locale]}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor="nt-create-version">
          <span className="label">판(1 이상의 정수)</span>
          <input
            className="input"
            id="nt-create-version"
            name="notification-template-version"
            type="number"
            min={1}
            step={1}
            value={draft.version}
            onChange={(e) => setDraft({ ...draft, version: e.currentTarget.value })}
          />
        </label>
        {issue ? (
          <p className="hint" role="status">
            {issue}
          </p>
        ) : null}
        {problem ? (
          <p className="hint" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="button" disabled={!ready} onClick={() => ready && onCreate(draft)}>
            등록
          </button>
        </div>
      </section>
    </Overlay>
  );
}
