// 로그인 카드들의 머리(로고, 관제·환경 배지).
import { envLabelOf } from '@/shared/lib/console-env';

export function LoginBrand() {
  return (
    <div className="row between">
      <span className="logo logo-sm">
        <i className="logo-mark" aria-hidden="true" />
        PEAKET
      </span>
      <span className="row" style={{ gap: 6 }}>
        <span className="badge badge-inverse">관제</span>
        <span className="badge badge-outline">{envLabelOf(__CONSOLE_ENV__, __PREVIEW__).label}</span>
      </span>
    </div>
  );
}
