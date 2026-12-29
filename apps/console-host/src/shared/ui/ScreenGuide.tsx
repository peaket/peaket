// 화면 머리 아래의 접힌 안내: 이 화면이 무엇이고 일이 어떤 차례로 흐르는지. 처음 쓰는 사람만 펴 보면 되므로 늘 접어 둔다.
import type { ReactNode } from 'react';
import './screen-guide.css';

export interface ScreenGuideStep {
  title: string;
  text: ReactNode;
}

export function ScreenGuide({ title, intro, steps, children }: { title: string; intro?: ReactNode; steps?: readonly ScreenGuideStep[]; children?: ReactNode }) {
  return (
    <details className="screen-guide">
      <summary className="t-sm fw-b">{title}</summary>
      <div className="screen-guide-body t-sm">
        {intro ? <p>{intro}</p> : null}
        {steps ? (
          <ol>
            {steps.map((step) => (
              <li key={step.title}>
                <b>{step.title}:</b> {step.text}
              </li>
            ))}
          </ol>
        ) : null}
        {children}
      </div>
    </details>
  );
}
