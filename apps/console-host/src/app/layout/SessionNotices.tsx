// 셸이 세션 때문에 보이는 안내: 유휴 만료 2분 전 경고, 갱신을 쉬는 중, 로그아웃 실패.
import { Overlay } from '@/shared/ui/Overlay';

/** 유휴 만료 2분 전 경고(d5 §7.1). Esc나 바깥 누름으로 닫히지 않는다: 닫으면 잠기는 것을 모른 채 하던 일을 잃는다 */
export function IdleWarning({ onContinue }: { onContinue: () => void }) {
  return (
    <Overlay>
      <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="idle-t" aria-describedby="idle-d" style={{ maxWidth: 420 }}>
        <h2 className="dialog-title" id="idle-t">
          2분 뒤 자동으로 잠깁니다
        </h2>
        <p className="t-sm" id="idle-d">
          1시간 동안 동작이 없으면 보안을 위해 세션이 끝납니다. 잠긴 뒤에는 비밀번호와 인증 앱 코드로 다시 로그인하면 이 화면으로 돌아옵니다.
        </p>
        <p className="t-xs muted">계속 사용해도 로그인은 처음 로그인한 때부터 최대 24시간까지만 유지됩니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-primary btn-block" type="button" onClick={onContinue}>
            계속 사용
          </button>
        </div>
      </section>
    </Overlay>
  );
}

export function RestNotice({ onResume }: { onResume: () => void }) {
  return (
    <div className="banner banner-warning" role="status">
      <div className="banner-body">
        <span className="banner-title">동작이 없어 실시간 갱신을 쉬고 있습니다</span>
        지금 보이는 값은 마지막으로 받은 것입니다. 화면을 누르면 다시 받습니다.
      </div>
      <button className="btn btn-outline btn-sm" type="button" onClick={onResume}>
        다시 받기
      </button>
    </div>
  );
}

export function LogoutFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="banner banner-warning" role="alert">
      <div className="banner-body">
        <span className="banner-title">로그아웃하지 못했습니다</span>
        아직 로그인된 상태입니다. 연결을 확인한 뒤 다시 시도해 주세요.
      </div>
      <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
        다시 시도
      </button>
    </div>
  );
}
