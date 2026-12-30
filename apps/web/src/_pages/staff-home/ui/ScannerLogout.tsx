'use client';
// SCR-061의 '지금 로그인한 스캐너' 칸과 [로그아웃](d5 §5.35, docs/features/identity.md §6.1, ADR-0541, I-T90).
// 로그아웃은 소셜 계정으로 다시 로그인한 뒤에만 된다. 돌아오면 재인증 토큰을 한 번 받아 그 스캐너 세션을 끝낸다. 규칙은 features/staff-scanner/flow.ts에 있다.
// 목록이 401이어도 로그인 화면으로 보내지 않는다. 로그인 여부는 같은 화면의 배정 목록이 정한다.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dialog } from '@peaket/ds/Dialog';
import { NoticeBanner } from '@peaket/ds/NoticeBanner';
import { LOGIN_PROVIDERS, PROVIDER_LOGIN_LABEL, type ProviderId } from '@/entities/provider';
import { browserScannerSessionApi, finishLogout, leaveForReauth, type LogoutOutcome, scannerNameOf, type ScannerRow, takePending } from '@/features/staff-scanner';
import { staffLoginHref } from '@/shared/lib/staff-fragment';

const PATH = '/staff';
type Notice = Extract<LogoutOutcome, { kind: 'notice' }>;

const tabStore = {
  get: (k: string) => window.sessionStorage.getItem(k),
  set: (k: string, v: string) => window.sessionStorage.setItem(k, v),
  remove: (k: string) => window.sessionStorage.removeItem(k),
};

export interface ScannerLogoutProps {
  /** 배정 목록에서 읽은 공연명. 아직 모르거나 못 읽었으면 null */
  titleOf: (eventId: string) => string | null;
  /** 로그아웃했거나 이미 끝난 것을 알았다. 배정 목록을 다시 읽게 한다 */
  onEnded: () => void;
}

function ScannerLine({ scanner, title, onLogout }: { scanner: ScannerRow; title: string | null; onLogout: () => void }) {
  const name = scannerNameOf(scanner);
  return (
    <div className="row items-center gap-3">
      <i className="ic ic-device" aria-hidden="true" />
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="row wrap items-center gap-2">
          <strong className="t-md">{name}</strong>
          {scanner.proxy ? <span className="badge">대신 켠 스캐너</span> : null}
        </span>
        {title ? <span className="t-sm muted">{title}</span> : null}
      </div>
      <button className="btn btn-outline btn-sm" type="button" aria-label={`${name} 로그아웃`} aria-haspopup="dialog" onClick={onLogout}>
        로그아웃
      </button>
    </div>
  );
}

export function ScannerLogout({ titleOf, onEnded }: ScannerLogoutProps) {
  const api = useMemo(() => browserScannerSessionApi(), []);
  const [scanners, setScanners] = useState<ScannerRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** 로그아웃 창을 연 스캐너 */
  const [target, setTarget] = useState<ScannerRow | null>(null);
  const [leaving, setLeaving] = useState(false);
  const attempt = useRef(0);
  const started = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const headingId = useId();

  const load = useCallback(async () => {
    const r = await api.current();
    setFailed(r.kind !== 'ok');
    setScanners(r.kind === 'ok' ? r.scanners : []);
  }, [api]);

  useEffect(() => {
    // 개발 모드가 효과를 두 번 돌려도 한 번만 잇는다(재인증 토큰은 한 번 쓴다)
    if (started.current) return;
    started.current = true;
    void (async () => {
      const pending = takePending(tabStore, Date.now());
      if (pending) {
        const out = await finishLogout(api, pending);
        if (out.kind === 'login') {
          window.location.assign(staffLoginHref(PATH));
          return;
        }
        setNotice(out);
        if (out.tone !== 'danger') onEnded();
      }
      await load();
    })();
  }, [api, load, onEnded]);

  const close = () => {
    // 갱신을 기다리는 사이 창을 닫으면 떠나지 않는다
    attempt.current += 1;
    setLeaving(false);
    setTarget(null);
  };

  const leave = async (provider: ProviderId) => {
    if (leaving || !target) return;
    const mine = ++attempt.current;
    setLeaving(true);
    const r = await leaveForReauth({
      api,
      storage: tabStore,
      now: Date.now,
      scanner: target,
      submit: () => {
        const form = formRef.current;
        if (!form) return;
        form.action = `/staff/auth/reauth/${provider}`;
        form.submit();
      },
      cancelled: () => attempt.current !== mine,
    });
    if (r.kind !== 'failed') {
      if (r.kind === 'login') window.location.assign(staffLoginHref(PATH));
      return;
    }
    close();
    setNotice({ kind: 'notice', tone: 'danger', text: r.text });
  };

  return (
    <>
      {notice ? (
        <NoticeBanner tone={notice.tone} role={notice.tone === 'danger' ? 'alert' : 'status'}>
          {notice.text}
        </NoticeBanner>
      ) : null}
      {failed ? (
        <div className="card row wrap items-center gap-3 px-4 py-[14px] md:px-5">
          <p className="t-sm muted grow" role="status">
            지금 로그인한 스캐너를 불러오지 못했습니다
          </p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void load()}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {scanners.length > 0 ? (
        <section className="card col gap-3 px-4 py-[14px] md:px-5 md:py-4" aria-labelledby={headingId}>
          <h2 className="t-sm muted" id={headingId}>
            지금 로그인한 스캐너
          </h2>
          {scanners.map((scanner) => (
            <ScannerLine
              key={scanner.sessionId}
              scanner={scanner}
              title={titleOf(scanner.eventId)}
              onLogout={() => {
                setNotice(null);
                setTarget(scanner);
              }}
            />
          ))}
        </section>
      ) : null}
      <Dialog
        open={target !== null}
        onClose={close}
        title="스캐너에서 로그아웃"
        description={`로그아웃하면 ${target ? scannerNameOf(target) : ''} 스캐너를 더 쓸 수 없습니다. 본인인지 확인하려고 한 번 더 로그인합니다. 지금 쓰는 스태프 계정을 골라 주세요.`}
        align="start"
        layout="auto"
        maxWidth={440}
      >
        <form ref={formRef} method="post" hidden>
          <input type="hidden" name="returnTo" value={PATH} />
        </form>
        <div className="col" style={{ gap: 10 }} role="group" aria-label="다시 로그인할 계정">
          {LOGIN_PROVIDERS.map((p) => (
            // 처리 중에도 초점이 버튼에 남게 disabled 대신 aria-disabled(누름은 leave가 막는다)
            <button key={p} className={`btn btn-${p} btn-lg btn-block`} type="button" aria-disabled={leaving || undefined} aria-busy={leaving || undefined} onClick={() => void leave(p)}>
              <i className={`prov prov-${p}`} aria-hidden="true" />
              {PROVIDER_LOGIN_LABEL[p]}
            </button>
          ))}
          <button className="btn btn-ghost btn-block" type="button" onClick={close}>
            닫기
          </button>
        </div>
      </Dialog>
    </>
  );
}
