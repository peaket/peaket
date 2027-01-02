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
  test: { isSending: boolean; sendTest: () => void };
}

export function EndpointAddress({ endpoint, editor, test }: EndpointAddressProps) {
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
            placeholder={isMember ? '등록한 웹훅 주소가 없습니다' : 'https://partner.example.com/peaket-webhook'}
            disabled={isMember}
            readOnly={saving}
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={urlError ? 'true' : undefined}
            aria-describedby="wh-url-h wh-url-e"
          />
          <span className="hint" id="wh-url-h">
            웹훅을 받을 우리 회사 서버의 주소입니다. https로 시작하는 443 포트 주소만 받습니다
          </span>
          {urlError ? (
            <span className="error-msg" id="wh-url-e" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {urlError}
            </span>
          ) : null}
        </div>
        <button className="btn btn-primary max-md:hidden" type="button" style={{ height: 48 }} {...adminButton(isMember, save, saving)}>
          {saving ? <span className="spinner" aria-hidden="true" /> : null}
          {endpoint ? '주소 저장' : '웹훅 등록'}
        </button>
      </div>
      {endpoint?.disabledReason === 'FAILING' ? (
        <div className="banner banner-danger" role="status">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">5일 동안 한 번도 받지 못해 보내기를 멈췄습니다. 주소를 확인한 뒤 다시 켜세요</span>
            다시 켜면 그 뒤에 생긴 일부터 보냅니다.
          </div>
        </div>
      ) : null}
      {endpoint ? (
        <div className="row between wrap" style={{ gap: 8 }}>
          <p className="row t-xs muted" style={{ gap: 6 }}>
            <i className="ic ic-check-circle ic-16 tx-success" aria-hidden="true" />
            저장됨 · 발급 {secretMasked(endpoint.secretIssuedAt)}
          </p>
          <div className="row wrap" style={{ gap: 8 }}>
            {endpoint.status === 'ACTIVE' ? (
              <button className="btn btn-outline btn-sm" type="button" {...adminButton(isMember, test.sendTest, saving || test.isSending)}>
                {test.isSending ? <span className="spinner" aria-hidden="true" /> : null}
                시험 웹훅 보내기
              </button>
            ) : null}
            <button className="btn btn-outline btn-sm max-md:hidden" type="button" {...adminButton(isMember, toggleStatus, saving)}>
              {endpoint.status === 'ACTIVE' ? '웹훅 끄기' : '다시 켜기'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
