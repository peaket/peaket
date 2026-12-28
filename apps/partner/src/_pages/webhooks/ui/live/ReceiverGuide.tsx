'use client';
// SCR-025 웹훅을 쓰는 차례와, 받는 서버를 만드는 개발자에게 넘길 내용(Standard Webhooks, docs/features/notify.md §9).
import { useState, type ReactNode } from 'react';
import { CopyButton } from '@/shared/ui/CopyButton';

const STEPS: readonly { title: string; body: string }[] = [
  { title: '받는 주소를 준비합니다', body: '우리 회사 서버에 웹훅을 받을 https 주소를 하나 만듭니다. 서버를 만드는 개발자에게 아래 내용을 전달하세요.' },
  { title: '주소를 등록하고 이벤트를 고릅니다', body: "'웹훅 주소' 칸에 적어 등록하고, '구독할 이벤트'에서 알림을 받을 일을 골라 저장합니다. 고른 것만 보냅니다." },
  { title: '서명 비밀을 받는 서버에 넣습니다', body: '등록하면 비밀이 한 번 보입니다. 복사해서 개발자에게 안전한 방법으로 전달하세요.' },
  { title: '시험 웹훅을 보내 확인합니다', body: "[시험 웹훅 보내기]를 누른 뒤 아래 발송 기록에 '성공'이 보이면 준비가 끝났습니다." },
];

const BODY_EXAMPLE = `{
  "type": "order.confirmed",
  "timestamp": "2026-12-28T05:00:00.000Z",
  "data": {
    "eventId": "회차 ID",
    "orderId": "주문 ID",
    "ticketCount": 2,
    "amount": 264000,
    "tiers": [{ "tierId": "등급 ID", "count": 2 }],
    "confirmedAt": "2026-12-28T05:00:00.000Z"
  }
}`;

const VERIFY_EXAMPLE = `import express from 'express';
import { Webhook } from 'standardwebhooks';

const webhook = new Webhook(process.env.PEAKET_WEBHOOK_SECRET); // whsec_…

express()
  .post('/peaket-webhook', express.raw({ type: 'application/json' }), (req, res) => {
    let event;
    try {
      event = webhook.verify(req.body, req.headers); // 서명과 시각(5분)을 함께 확인
    } catch {
      return res.sendStatus(400);
    }
    res.sendStatus(204); // 10초 안에 먼저 답하고, 일은 그 뒤에 처리
    handle(req.headers['webhook-id'], event); // 같은 webhook-id는 한 번만 처리
  })
  .listen(443);`;

export function ReceiverGuide() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <aside className="card-flat col p-5 lg:px-6" style={{ gap: 14 }} aria-labelledby="h-guide">
      <h2 className="t-md fw-b" id="h-guide">
        웹훅을 쓰는 차례
      </h2>
      <ol className="col" style={{ gap: 12 }}>
        {STEPS.map(({ title, body }, i) => (
          <li key={title} className="row t-sm" style={{ gap: 10, alignItems: 'flex-start' }}>
            <span className="step-num" aria-hidden="true">
              {i + 1}
            </span>
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="fw-b">{title}</span>
              <span className="muted">{body}</span>
            </span>
          </li>
        ))}
      </ol>
      <button className="btn btn-outline btn-sm" type="button" aria-expanded={isOpen} aria-controls="wh-dev-guide" style={{ alignSelf: 'flex-start' }} onClick={() => setIsOpen((open) => !open)}>
        개발자에게 전달할 내용
        <i className={isOpen ? 'ic ic-chevron-up ic-16' : 'ic ic-chevron-down ic-16'} aria-hidden="true" />
      </button>
      <div id="wh-dev-guide">{isOpen ? <DeveloperGuide /> : null}</div>
    </aside>
  );
}

function DeveloperGuide() {
  return (
    <div className="col t-sm" style={{ gap: 14 }}>
      <ul className="col" style={{ gap: 6, paddingLeft: 18, listStyle: 'disc' }}>
        <li>POST로 JSON을 보냅니다. 10초 안에 2xx로 답하면 성공이고, 그 밖의 응답과 리디렉션은 실패로 봅니다.</li>
        <li>
          <Mono>webhook-signature</Mono>는 <Mono>webhook-id.webhook-timestamp.본문</Mono>의 HMAC-SHA256입니다. 키는 비밀에서 <Mono>whsec_</Mono>를 떼고 base64로 푼 값입니다. 본문은 다시
          직렬화하지 말고 받은 그대로 씁니다.
        </li>
        <li>
          <Mono>webhook-timestamp</Mono>가 지금과 5분 넘게 다르면 받지 않습니다.
        </li>
        <li>
          같은 이벤트가 두 번 올 수 있고 순서는 보장하지 않습니다. <Mono>webhook-id</Mono>로 이미 처리한 것을 거릅니다.
        </li>
        <li>비밀을 재발급하면 24시간 동안 서명이 두 개(공백으로 구분) 옵니다. 하나만 맞으면 됩니다.</li>
        <li>
          시험 웹훅의 type은 <Mono>webhook.test</Mono>입니다. 서명만 확인하고 2xx로 답하세요.
        </li>
      </ul>
      <Example title="본문 예(판매 확정)" code={BODY_EXAMPLE} />
      <Example title="서명 확인 예(Node.js, Standard Webhooks 공개 라이브러리)" code={VERIFY_EXAMPLE} />
      <p className="t-xs muted">Standard Webhooks는 공개 규격이라 Python·Java·Go 등 다른 언어의 라이브러리도 그대로 쓸 수 있습니다.</p>
    </div>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return <span className="mono">{children}</span>;
}

function Example({ title, code }: { title: string; code: string }) {
  return (
    <div className="col" style={{ gap: 6, minWidth: 0 }}>
      <span className="fw-b">{title}</span>
      <pre className="code" style={{ margin: 0, fontSize: 12, lineHeight: '18px', overflowX: 'auto' }} tabIndex={0} aria-label={title}>
        {code}
      </pre>
      <CopyButton text={code} label="예시 복사" />
    </div>
  );
}
