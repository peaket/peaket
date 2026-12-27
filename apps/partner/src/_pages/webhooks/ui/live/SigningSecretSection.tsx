'use client';
// SCR-025 서명 비밀. 발급하거나 재발급한 직후에만 원문을 한 번 보이고, 그 밖에는 가린 값만 보인다.
import { useAdminGate } from '@/features/admin-only';
import type { WebhookEndpoint } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';
import { secretMasked } from '../../model/live';
import type { NewSecret, SigningSecret } from '../../model/use-signing-secret';
import { adminButton } from './member-gate';

export interface SigningSecretSectionProps {
  endpoint: WebhookEndpoint | null;
  signing: SigningSecret;
}

export function SigningSecretSection({ endpoint, signing }: SigningSecretSectionProps) {
  const { newSecret, forgetNewSecret, askRotation } = signing;
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md fw-b">서명 비밀</h3>
        {endpoint ? (
          <span className="badge badge-success">
            <i className="ic ic-check" aria-hidden="true" />
            발급됨 {secretMasked(endpoint.secretIssuedAt)}
          </span>
        ) : null}
      </div>
      {endpoint && newSecret ? <SecretOnce {...newSecret} onSeen={() => forgetNewSecret(endpoint.endpointId)} /> : <SecretMasked endpoint={endpoint} onRotate={askRotation} />}
    </div>
  );
}

function SecretOnce({ secret, previousValidUntil, onSeen }: NewSecret & { onSeen: () => void }) {
  return (
    <>
      <div className="banner banner-warning" role="status">
        <i className="ic ic-eye" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">지금 한 번만 보입니다</span>이 화면을 벗어나면 다시 볼 수 없습니다. 복사해서 받는 서버에 넣으세요.
        </div>
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'stretch' }}>
        <div className="code grow" style={{ fontSize: 14, wordBreak: 'break-all' }}>
          {secret}
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void navigator.clipboard?.writeText(secret).catch(() => undefined)}>
          복사
        </button>
      </div>
      {previousValidUntil ? <p className="t-xs muted">이전 비밀은 {kstStamp(previousValidUntil)}까지 함께 유효합니다.</p> : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onSeen}>
          비밀을 확인했습니다
        </button>
      </div>
    </>
  );
}

function SecretMasked({ endpoint, onRotate }: { endpoint: WebhookEndpoint | null; onRotate: () => void }) {
  const { isMember } = useAdminGate();
  return (
    <>
      <div className="input-group is-disabled">
        <i className="ic ic-key" aria-hidden="true" />
        <input className="mono" style={{ width: '100%', minWidth: 0 }} type="text" readOnly value={secretMasked(endpoint?.secretIssuedAt ?? null)} />
      </div>
      <div className="row between wrap" style={{ gap: 8 }}>
        <p className="t-xs muted">비밀은 발급하거나 재발급한 직후에 한 번만 전체를 보여 드립니다.</p>
        {endpoint ? (
          <button className="btn btn-outline btn-sm" type="button" {...adminButton(isMember, onRotate)}>
            <i className="ic ic-refresh" aria-hidden="true" />
            서명 비밀 재발급
          </button>
        ) : null}
      </div>
    </>
  );
}
