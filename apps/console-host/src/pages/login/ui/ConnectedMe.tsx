// SCR-028 내 계정 연결 화면(/me, 셸 안). 계정 칸의 이름·역할·지정은 GET /v1/ops/auth/sessions/me에서 읽고,
// 호스트 저장소에도 넣어 셸(역할별 메뉴·이름)이 같은 값을 그리게 한다. 세션이 끝났으면 로그인 화면으로 보낸다.
// 보안 설정·로그인한 기기는 아직 잇지 않아 견본 대신 ConnectedSecurity가 그 사실을 적는다. 화면 설정은 이 브라우저의 값이다.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { operatorOfSession } from '@/entities/operator';
import { useHostStore } from '@/features/preview-host';
import { fetchOpsSession } from '@/shared/api/session';
import { useLayout } from '@/shared/lib/layout';
import { useMainStyle } from '@/shared/model/shell';
import { useUiPrefs } from '@/shared/lib/theme';
import { useDocumentTitle } from '@/shared/lib/title';
import { ME_DEFAULT } from '../states';
import { MeD, ME_MAIN_STYLE_D, valsD } from './board-d';
import { MeM, ME_MAIN_STYLE_M, valsM } from './board-m';
import { MeT, ME_MAIN_STYLE_T, valsT } from './board-t';
import type { MeView } from './me';

type Load = { kind: 'loading' } | { kind: 'ready'; me: MeView } | { kind: 'error' };

/** 셸 안의 작은 카드(세션 확인 중·실패). 보드의 card/pad-lg 클래스를 그대로 쓴다 */
function Note({ title, children, tone }: { title: string; children?: ReactNode; tone?: 'error' }) {
  return (
    <section className="card pad-lg col" style={{ gap: 12, maxWidth: 560 }} role={tone === 'error' ? 'alert' : 'status'}>
      <h1 className="t-lg">{title}</h1>
      {children}
    </section>
  );
}

export function ConnectedMe() {
  const layout = useLayout();
  const navigate = useNavigate();
  const prefs = useUiPrefs();
  const setSession = useHostStore((s) => s.setSession);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useDocumentTitle('내 계정');
  useMainStyle(layout === 'desktop' ? ME_MAIN_STYLE_D : layout === 'tablet' ? ME_MAIN_STYLE_T : ME_MAIN_STYLE_M, `me-${layout}`);

  useEffect(() => {
    let alive = true;
    void (async () => {
      setLoad((p) => (p.kind === 'ready' ? p : { kind: 'loading' }));
      const r = await fetchOpsSession();
      if (!alive) return;
      if (r.kind === 'session') {
        const known = useHostStore.getState().session?.email ?? '';
        const op = operatorOfSession(r.session, known);
        if (!op) {
          setSession(null);
          navigate('/login?notice=no-role', { replace: true });
          return;
        }
        setSession(op);
        setLoad({ kind: 'ready', me: { name: op.name, email: op.email, role: op.role, designations: op.designations, connected: true } });
        return;
      }
      if (r.kind === 'unauthorized') {
        setSession(null);
        navigate('/login?notice=expired', { replace: true });
        return;
      }
      setLoad({ kind: 'error' });
    })();
    return () => {
      alive = false;
    };
  }, [attempt, navigate, setSession]);

  if (load.kind === 'ready') {
    const me = load.me;
    return layout === 'desktop' ? (
      <MeD v={valsD(ME_DEFAULT)} prefs={prefs} me={me} />
    ) : layout === 'tablet' ? (
      <MeT v={valsT(ME_DEFAULT)} prefs={prefs} me={me} />
    ) : (
      <MeM v={valsM(ME_DEFAULT)} prefs={prefs} me={me} />
    );
  }
  if (load.kind === 'error') {
    return (
      <Note title="내 계정을 읽지 못했습니다" tone="error">
        <p className="t-sm muted">세션을 확인하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.</p>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" type="button" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button>
          <Link className="btn btn-secondary" to="/dashboard">대시보드로</Link>
        </div>
      </Note>
    );
  }
  return (
    <Note title="내 계정">
      <p className="t-sm muted" role="status">세션을 확인하는 중입니다…</p>
    </Note>
  );
}
