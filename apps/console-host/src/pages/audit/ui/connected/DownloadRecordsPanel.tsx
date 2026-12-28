// SCR-031 '명단 다운로드 기록' 탭. 관제가 읽을 경로가 서버에 아직 없어, 지금 볼 수 있는 곳을 알린다.
export function DownloadRecordsPanel() {
  return (
    <section className="widget" aria-labelledby="audit-downloads-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-downloads-h">
          명단 다운로드 기록
        </h2>
      </div>
      <div className="state">
        <span className="state-icon">
          <i className="ic ic-download" aria-hidden="true" />
        </span>
        <h3 className="t-md">관제에서는 아직 볼 수 없습니다</h3>
        <p className="t-sm muted">예매자 명단을 누가 언제 왜 내려받았는지는 파트너 콘솔의 정산·명단 화면에서 회차마다 봅니다. 필요하면 해당 파트너사에 요청해 주세요.</p>
      </div>
    </section>
  );
}
