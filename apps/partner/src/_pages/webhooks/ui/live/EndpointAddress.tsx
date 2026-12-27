'use client';
// SCR-025 웹훅 주소의 입력·저장과 켜고 끄기
import { useAdminGate } from '@/features/admin-only';
import type { WebhookEndpoint } from '@/shared/api/partner-live';
import { secretMasked } from '../../model/live';
import type { EndpointEditor } from '../../model/use-endpoint-editor';
import { adminButton } from './member-gate';

export interface EndpointAddressProps {
  /** null이면 새 주소를 등록한다 */
  endpoint: WebhookEndpoint | null;
  editor: EndpointEditor;
}

export function EndpointAddress({ endpoint, editor }: EndpointAddressProps) {
  const { isMember } = useAdminGate();
  const { url, setUrl, urlError, saving, save, toggleStatus } = editor;
  return (
    <div className="col" style={{ gap: 8 }}>
      <label className="label" htmlFor="wh-url">
        웹훅 주소 (필수)
      </label>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div className="field grow">
          <input
            className={urlError ? 'input is-error' : 'input'}
            id="wh-url"
            type="url"
            inputMode="url"
            value={url}
            readOnly={saving}
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={urlError ? 'true' : undefined}
            aria-describedby="wh-url-h wh-url-e"
          />
          <span className="hint" id="wh-url-h">
            https로 시작하는 443 포트 주소만 받습니다
          </span>
          {urlError ? (
            <span className="error-msg" id="wh-url-e" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {urlError}
            </span>
          ) : null}
        </div>
        <button className="btn btn-primary" type="button" style={{ height: 48 }} {...adminButton(isMember, save, saving)}>
          {saving ? <span className="spinner" aria-hidden="true" /> : null}
          {endpoint ? '주소 저장' : '웹훅 등록'}
        </button>
      </div>
      {endpoint ? (
        <div className="row between wrap" style={{ gap: 8 }}>
          <p className="row t-xs muted" style={{ gap: 6 }}>
            <i className="ic ic-check-circle ic-16 tx-success" aria-hidden="true" />
            저장됨 · 발급 {secretMasked(endpoint.secretIssuedAt)}
          </p>
          <button className="btn btn-outline btn-sm" type="button" {...adminButton(isMember, toggleStatus, saving)}>
            {endpoint.status === 'ACTIVE' ? '웹훅 끄기' : '다시 켜기'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
