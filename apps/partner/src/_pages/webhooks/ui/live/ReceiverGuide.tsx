// SCR-025 받는 서버가 웹훅을 믿기 전에 확인할 것(Standard Webhooks)
export function ReceiverGuide() {
  return (
    <aside className="card-flat col p-5 lg:px-6" style={{ gap: 12 }} aria-labelledby="h-guide">
      <h2 className="t-md fw-b" id="h-guide">
        받는 서버에서 확인할 것
      </h2>
      <ol className="col" style={{ gap: 12 }}>
        <li className="row t-sm" style={{ gap: 10, alignItems: 'flex-start' }}>
          <span className="step-num" aria-hidden="true">
            1
          </span>
          <span>
            <span className="mono">webhook-timestamp</span>가 지금과 5분 넘게 다르면 받지 않습니다.
          </span>
        </li>
        <li className="row t-sm" style={{ gap: 10, alignItems: 'flex-start' }}>
          <span className="step-num" aria-hidden="true">
            2
          </span>
          <span>
            <span className="mono">webhook-id</span>로 이미 받은 이벤트를 거릅니다. 다시 보낼 때도 같은 값입니다.
          </span>
        </li>
        <li className="row t-sm" style={{ gap: 10, alignItems: 'flex-start' }}>
          <span className="step-num" aria-hidden="true">
            3
          </span>
          <span>
            받은 본문을 다시 직렬화하지 말고 그대로 <span className="mono">webhook-signature</span>를 검증합니다.
          </span>
        </li>
      </ol>
    </aside>
  );
}
