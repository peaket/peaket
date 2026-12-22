// 내 계정(/me)의 보안 설정·로그인한 기기 자리(실제 화면). 보드의 값(비밀번호 변경일·패스키 1개·복구 코드 8개·기기 둘)은 견본이라 그리지 않고,
// 이 화면에서 아직 할 수 없다는 것과 지금 할 수 있는 길만 적는다.
export function ConnectedSecurity({ padding }: { padding: 'pad' | 'pad-lg' }) {
  return (
    <section className={`card ${padding} col`} style={{ gap: 10 }} aria-labelledby="me-sec">
      <h2 className="t-lg" id="me-sec">
        보안 설정과 로그인한 기기
      </h2>
      <p className="t-sm">비밀번호·인증 앱·패스키·복구 코드와 로그인한 기기는 아직 이 화면에서 보거나 바꿀 수 없습니다.</p>
      <ul className="col t-sm muted" style={{ gap: 6 }}>
        <li>이 기기에서 나가려면 오른쪽 위 계정 메뉴의 [로그아웃]을 누르세요.</li>
        <li>다른 기기의 로그인을 끊으려면 commander에게 계정·세션 화면의 [모든 세션 강제 종료]를 요청하세요.</li>
      </ul>
    </section>
  );
}
