// 순번 추첨 안내(/help/shuffle, SCR-019 ⑦이 잇는 문서, ADR-0461). 앞은 누구나 읽는 설명과 체험, 뒤는 직접 다시 계산할 사람을 위한 재현 규격이다.
// 규격의 정본은 docs/features/queue-admission.md §2 '재현 규격'과 ADR-0050 결정 7이다. 정본을 고치면 이 글도 고친다.
import { AppShell } from '@/widgets/app-shell';
import { FairnessSteps } from './FairnessSteps';
import { ShuffleDemo } from './ShuffleDemo';

const QUESTIONS: readonly { q: string; a: string }[] = [
  { q: '일찍 들어오면 앞 번호를 받나요?', a: '아니요. 오픈 전에 대기실에 들어온 분은 모두 같은 조건입니다. 1분 전에 와도 1시간 전에 와도 순번이 앞설 확률은 같습니다.' },
  { q: '피켓이 특정 사람을 앞에 세울 수 있나요?', a: '명단을 닫은 뒤에 외부 기관의 숫자가 나오고, 피켓의 비밀 값은 그보다 먼저 지문으로 공개됩니다. 결과를 본 뒤에 값을 바꾸면 지문이 맞지 않아 누구나 알 수 있습니다.' },
  { q: '오픈 뒤에 들어오면 어떻게 되나요?', a: '대기실에 있던 분들 뒤에 도착한 순서대로 섭니다.' },
  { q: '비밀 값은 왜 1시간 뒤에 공개하나요?', a: '판매가 몰리는 동안 다른 사람의 순번을 미리 계산해 거래하는 일을 막기 위해서입니다.' },
];

const SPEC: readonly { title: string; body: string; code?: readonly string[] }[] = [
  { title: '1. 커밋', body: '대기실을 열 때 아래 값을 공개합니다. 사용할 drand 체인(quicknet), 라운드 번호, 알고리즘 버전도 함께 공개합니다.', code: ['commitment = SHA-256("PEAKET-shuffle-v1" ‖ 회차 ID ‖ 시드)'] },
  { title: '2. 참가자 명단', body: '참가 토큰의 SHA-256 해시를 오름차순으로 정렬합니다. 정렬한 목록으로 머클 트리를 만들고 맨 위 값(루트)을 공개합니다. 짝이 없는 끝 마디는 그대로 올립니다.', code: ['leaf = SHA-256(0x00 ‖ 토큰 해시)', 'node = SHA-256(0x01 ‖ 왼쪽 ‖ 오른쪽)'] },
  { title: '3. 결합 키', body: '시드, 공개 무작위 숫자(비콘), 머클 루트, 회차 ID를 이어 붙여 키를 만듭니다. 비콘 값은 drand 서명의 SHA-256입니다.', code: ['K = SHA-256(시드 ‖ 비콘 ‖ 머클 루트 ‖ 회차 ID)'] },
  { title: '4. 섞기', body: '정렬한 명단을 피셔-예이츠 방식으로 끝에서부터 섞습니다. 난수는 아래 블록을 32비트씩 여덟 조각으로 나눠 차례로 씁니다. 한쪽으로 치우치지 않도록, 나누어떨어지지 않는 구간의 값은 버리고 다음 조각을 씁니다.', code: ['block(i) = SHA-256(K ‖ i)   (i는 0부터 세는 64비트 정수, 큰 자리부터)'] },
  { title: '5. 확인', body: '섞은 결과에서 내 토큰 해시가 놓인 자리가 내 순번입니다. 시드의 지문, 서명의 해시, 머클 루트가 공개한 값과 모두 같아야 일치로 봅니다.' },
];

export function ShuffleGuidePage() {
  return (
    <AppShell variant="default">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[976px] gap-12 px-4 pt-6 pb-14 md:gap-16 md:px-6 md:pt-10 lg:pb-20">
          <header className="col gap-2.5">
            <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">순번 추첨은 이렇게 합니다</h1>
            <p className="t-md muted">제비뽑기 통을 유리로 만들었다고 생각하시면 됩니다. 무엇을 넣었고 어떻게 섞었는지 누구나 볼 수 있습니다.</p>
          </header>

          <section className="col gap-4" aria-labelledby="g-how">
            <h2 className="t-lg" id="g-how">
              네 걸음으로 정합니다
            </h2>
            <FairnessSteps />
          </section>

          <section className="col gap-4" aria-labelledby="g-try">
            <h2 className="t-lg" id="g-try">
              직접 섞어 보세요
            </h2>
            <ShuffleDemo />
          </section>

          <section className="col gap-4" aria-labelledby="g-faq">
            <h2 className="t-lg" id="g-faq">
              자주 묻는 질문
            </h2>
            <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
              {QUESTIONS.map((x) => (
                <div key={x.q} className="col gap-1.5">
                  <dt className="t-md fw-b">{x.q}</dt>
                  <dd className="t-sm muted">{x.a}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="col gap-4" aria-labelledby="g-spec">
            <div className="col gap-1">
              <h2 className="t-lg" id="g-spec">
                재현 규격과 알고리즘
              </h2>
              <p className="t-sm muted">순번을 처음부터 다시 계산하려는 분을 위한 설명입니다. ‖ 기호는 값을 이어 붙인다는 뜻입니다.</p>
            </div>
            <ol className="col gap-6">
              {SPEC.map((x) => (
                <li key={x.title} className="col gap-2">
                  <h3 className="t-md fw-b">{x.title}</h3>
                  <p className="t-sm muted">{x.body}</p>
                  {x.code ? (
                    <pre className="card-flat mono overflow-x-auto p-4 text-[13px] leading-[20px]" tabIndex={0} aria-label={`${x.title} 식`}>
                      {x.code.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </main>
    </AppShell>
  );
}
