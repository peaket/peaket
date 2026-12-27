// SCR-031 '명단 다운로드 기록' 탭. 읽을 경로가 서버에 생길 때까지 자리만 둔다.
export function DownloadRecordsPanel() {
  return (
    <section className="widget" aria-labelledby="audit-downloads-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-downloads-h">명단 다운로드 기록</h2>
        <span className="badge">원천 연결 전</span>
      </div>
      <div className="widget-body t-sm muted">파트너 예매자 명단 보기·내려받기 기록을 읽는 경로가 아직 서버에 없습니다. 경로가 생기면 일시·계정·사유·건수를 여기서 봅니다.</div>
    </section>
  );
}
