// 현장 스태프 전용 로그인(스태프 호스트, ADR-0490). 팬 로그인 화면과 분리되어 있고 계정도 따로 만든다.
import { LogoWordmark } from '@peaket/ds/LogoWordmark';
import { NoticeBanner } from '@peaket/ds/NoticeBanner';
import { LOGIN_PROVIDERS, PROVIDER_LOGIN_LABEL } from '@/entities/provider';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';

function safeNext(raw: string | string[] | undefined): string {
  const v = typeof raw === 'string' ? raw : '';
  return v.startsWith('/') && !v.startsWith('//') ? v : '/';
}

export async function StaffLoginPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const failed = typeof sp.error === 'string';
  return (
    <AppShell variant="staff" staff={{ closeHref: '/' }}>
      <main className="page-main justify-center px-4 pt-8 pb-12 md:items-center md:bg-(--surface-basement) md:px-6 md:pt-14 md:pb-[72px] lg:px-8 lg:pt-16 lg:pb-20" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[400px] gap-6 md:rounded-(--r-xl) md:border md:border-(--border) md:bg-(--surface) md:px-7 md:pt-9 md:pb-8">
          <div className="col items-center text-center" style={{ gap: 16 }}>
            <LogoWordmark size="lg" />
            <h1 className="t-lg">현장 스태프 계정으로 로그인합니다</h1>
            <p className="t-sm muted">파트너가 보낸 초대 메일의 주소와 같은 계정으로 로그인해 주세요. 예매에 쓰는 팬 계정과는 따로 관리됩니다.</p>
          </div>
          {failed ? (
            <NoticeBanner tone="danger" role="alert">
              로그인에 실패했습니다. 다시 시도해 주세요
            </NoticeBanner>
          ) : null}
          <div className="col" style={{ gap: 10 }} role="group" aria-label="스태프 소셜 계정으로 로그인">
            {LOGIN_PROVIDERS.map((p) => (
              <form key={p} method="post" action={`/staff/auth/${p}`}>
                <input type="hidden" name="returnTo" value={next} />
                <button className={`btn btn-${p} btn-lg btn-block`} type="submit">
                  <i className={`prov prov-${p}`} aria-hidden="true" />
                  {PROVIDER_LOGIN_LABEL[p]}
                </button>
              </form>
            ))}
          </div>
          <p className="t-xs muted text-center">로그인에 문제가 있으면 초대한 파트너에게 다시 초대를 요청해 주세요.</p>
        </div>
      </main>
    </AppShell>
  );
}
