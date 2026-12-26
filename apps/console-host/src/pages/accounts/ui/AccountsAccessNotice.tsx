// SCR-064 화면을 쓸 수 없을 때의 안내(확인 중·주소 없음·로그인 만료·권한 밖·확인 실패).
import { roleLabel, type AccountRole } from '../model/accounts';
import type { AccountsAccess } from '../model/use-accounts-access';

const TITLE = '관리 계정·세션';

export interface AccountsAccessNoticeProps {
  access: Exclude<AccountsAccess, 'ok'>;
  /** 지금 로그인한 역할. 모르면 undefined다 */
  role: string | undefined;
  errorText: string | null;
}

export function AccountsAccessNotice({ access, role, errorText }: AccountsAccessNoticeProps) {
  switch (access) {
    case 'checking':
      return (
        <section className="widget" role="status" aria-busy="true">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">로그인한 관리 계정을 확인하고 있습니다…</p>
        </section>
      );
    case 'config':
      return (
        <section className="widget" role="alert">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">관제 API 주소가 설정되지 않아 관리 계정을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
        </section>
      );
    case 'login':
      return (
        <section className="widget" role="alert">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm">로그인이 만료되었습니다. 다시 로그인한 뒤 이 화면을 열어 주세요.</p>
          <a className="btn btn-primary" href="/login">
            로그인
          </a>
        </section>
      );
    case 'denied':
      return (
        <section className="widget" role="alert">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm">이 화면은 operator·commander만 씁니다. 지금 역할은 {role ? roleLabel(role as AccountRole) : '알 수 없음'}입니다.</p>
          <p className="t-xs muted">계정 초대·역할·세션은 서버가 요청마다 다시 권한을 봅니다.</p>
        </section>
      );
    case 'error':
      return (
        <section className="widget" role="alert">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm">{errorText ?? '세션을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'}</p>
          <button className="btn btn-secondary" type="button" onClick={() => window.location.reload()}>
            다시 열기
          </button>
        </section>
      );
  }
}
