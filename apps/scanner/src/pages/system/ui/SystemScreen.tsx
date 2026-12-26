// SCR-059 시스템 안내(스캐너 셸 변형). 경로 /error(500·404·429)와 없는 주소(404). 시각 기준: 캔버스 보드 SCR-059-scanner·-scanner-t.
// 정본: docs/design/d5 §5.33(CMP-045 page 틀). 문구는 일반 안내만 쓰고 스택·토큰을 보이지 않는다(ASVS 16.5.1).
// 가로 보드는 없어 휴대폰 세로 카드를 가운데 520px 폭으로 둔다(추천안).
import type { CSSProperties } from "react";
import { LiveShell, useLiveView, withLive } from "../../../widgets/live-session";
import { useScannerLayout, type ScannerLayout } from "../../../shared/lib/layout";
import { Link, useLocation } from "../../../shared/lib/router";

export type SystemState = "500" | "404" | "429";

export function systemMain(layout: ScannerLayout): { mainClassName: string; mainStyle: CSSProperties } {
  const mainStyle: CSSProperties =
    layout === "t"
      ? { padding: "48px 24px", justifyContent: "center", alignItems: "center" }
      : layout === "p"
        ? { padding: "24px 16px", justifyContent: "center" }
        : { padding: "16px", justifyContent: "center", alignItems: "center" };
  return { mainClassName: "col", mainStyle };
}

/** 실제 연결. 한도(429)는 요청마다 그 화면이 알리므로 이 화면은 500과 404만 그린다 */
export function SystemScreen({ notFound = false }: { notFound?: boolean }) {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  return (
    <LiveShell view={view} layout={layout} {...systemMain(layout)}>
      <SystemBody state={notFound ? "404" : "500"} layout={layout} scanHref={withLive("/scan", search)} onRetry={() => window.location.reload()} />
    </LiveShell>
  );
}

export function SystemBody({ state, layout, scanHref, onRetry, waitSec = 0 }: { state: SystemState; layout: ScannerLayout; scanHref: string; onRetry(): void; /** 429에서 저절로 다시 할 때까지 남은 초 */ waitSec?: number }) {
  const t = layout === "t";
  const card: CSSProperties = t
    ? { width: "100%", maxWidth: 520, padding: "48px 40px", gap: 20 }
    : { padding: "36px 20px", gap: 16, ...(layout === "p" ? null : { width: "100%", maxWidth: 520 }) };
  const h1 = t ? "t-2xl" : "t-xl";
  return (
    <>
      {state === "500" ? (
        <section className="card state" role="alert" style={card} aria-labelledby="h-500">
          <span className="state-icon is-danger">
            <i className="ic ic-alert-circle" aria-hidden="true" />
          </span>
          <h1 className={h1} id="h-500">
            일시적인 오류입니다. 잠시 후 다시 시도해 주세요
          </h1>
          <button className="btn btn-primary btn-xl btn-block" type="button" onClick={onRetry}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
          <Link className="btn btn-outline btn-lg btn-block" href={scanHref}>
            스캔 화면으로 돌아가기
          </Link>
        </section>
      ) : null}
      {state === "404" ? (
        <section className="card state" style={card} aria-labelledby="h-404">
          <span className="state-icon">
            <i className="ic ic-help" aria-hidden="true" />
          </span>
          <h1 className={h1} id="h-404">
            주소를 찾을 수 없습니다
          </h1>
          <Link className="btn btn-primary btn-xl btn-block" href={scanHref}>
            스캔 화면으로 가기
          </Link>
        </section>
      ) : null}
      {state === "429" ? (
        <section className="card state" style={card} aria-labelledby="h-429">
          <span className="state-icon is-warning">
            <i className="ic ic-clock" aria-hidden="true" />
          </span>
          <h1 className={h1} id="h-429">
            요청이 많아 잠시 기다려야 합니다.
          </h1>
          <p className={t ? "t-xl" : "t-lg"}>{waitSec}초 뒤 자동으로 다시 시도합니다</p>
          <span className="timer is-warning" role="timer" aria-label={`자동으로 다시 시도할 때까지 ${waitSec}초`}>
            <i className="ic ic-clock" aria-hidden="true" />
            {waitSec}초
          </span>
          <Link className="btn btn-outline btn-lg btn-block" href={scanHref}>
            스캔 화면으로 돌아가기
          </Link>
        </section>
      ) : null}
    </>
  );
}
