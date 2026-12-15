// 순번을 정하는 과정을 쉬운 말 네 걸음으로(소유자 결정 2026-12-14). 셔플 검증 화면과 안내 문서가 함께 쓴다.
// done을 주면 이 회차에서 어디까지 공개됐는지 표시한다.
const STEPS: readonly { icon: string; title: string; text: string }[] = [
  { icon: 'ic-lock', title: '피켓이 비밀 값을 봉인합니다', text: '대기실을 열기 전에 비밀 값을 하나 만들고, 그 지문(해시)을 먼저 공개합니다. 나중에 값을 바꾸면 지문이 달라져 바로 들킵니다.' },
  { icon: 'ic-users', title: '오픈 순간 참가자 명단을 닫습니다', text: '대기실에 있던 사람의 명단을 그 자리에서 닫고 명단의 지문도 공개합니다. 뒤에 사람을 넣거나 뺄 수 없습니다.' },
  { icon: 'ic-globe', title: '외부 기관이 무작위 숫자를 발표합니다', text: '여러 나라 기관이 함께 만드는 공개 무작위 숫자(drand)를 받습니다. 명단을 닫은 뒤에 나오므로 피켓도 미리 알 수 없습니다.' },
  { icon: 'ic-refresh', title: '세 값을 섞어 순번을 정합니다', text: '비밀 값, 명단, 공개 숫자를 넣으면 누가 계산해도 같은 순서가 나옵니다. 오픈 1시간 뒤 비밀 값까지 공개해 누구나 다시 계산할 수 있습니다.' },
];

export function FairnessSteps({ done }: { done?: readonly boolean[] }) {
  return (
    <ol className="grid gap-3 md:grid-cols-2 lg:gap-4">
      {STEPS.map((s, i) => (
        <li key={s.title} className="card row items-start gap-4 p-4 md:p-5">
          <span className="state-icon is-primary h-11 w-11 flex-none">
            <i className={`ic ${s.icon}`} aria-hidden="true" />
          </span>
          <span className="col grow gap-1">
            <span className="row wrap gap-2">
              <span className="t-md fw-b">
                {i + 1}. {s.title}
              </span>
              {done ? <span className={done[i] ? 'badge badge-success' : 'badge'}>{done[i] ? '공개됨' : '공개 전'}</span> : null}
            </span>
            <span className="t-sm muted">{s.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
