// SCR-069 포렌식 리플레이 1단계 데모(d5 §7.17, docs/features/forensic-replay.md §2). 관제 셸 없이 자체 머리를 둔 한 페이지다.
// 디자인 캔버스 보드 SCR-069-d(데스크톱 1280 이상)·t(태블릿 768~1279)·m(휴대폰)을 배치마다 그대로 옮겼다. 데이터는 보드의 합성 예시다.
// 상태는 ?state=(보드 state 열거값), 테마는 다크가 처음 값이고 ?theme=light로 라이트를 본다(보드 루트가 pk dark).
// 데이터 원천은 ?source=조사|연구로 고른다(없으면 합성, d5 §7.17·OpenSpec add-fraud-investigation-screens 결정 7). 원천마다 상태 목록이 다르다(lib/source.ts).
// 머리의 [이 시나리오 내려받기]는 생성기로 만든 파일을 내려받고, [파일 불러오기]로 연 합성 파일은 운영 빌드와 같은 재생 화면으로 재생한다(정본 §2.1·§3.2, F-04-17).
// 불러온 파일의 재생 화면·거절 띠는 배치(View) 밖에 그린다. 크기 경계를 넘어 배치가 바뀌어도 재생 화면이 다시 붙지 않아 구간·조건이 남는다(F-04-17 2차 D11).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';
import { resolvePreviewState, StateSwitcher } from '@peaket/ds/Preview';
import { useLayout } from './lib/layout';
import type { ReplaySession } from './lib/replay/session';
import { DEFAULT_STATE, parseSource, SOURCES, sourceParam, sourceSearch, statesFor, type Source } from './lib/source';
import { goState, useSearch } from './lib/url';
import { BOARD_SEED, ReplayProvider, type FileBusy, type ReplayControls, type Speed } from './screen/controls';
import { FileRejectMain } from './screen/file-reject';
import { saveFile } from './screen/save-file';

// 배치마다 보드를 따로 받는다(휴대폰이 데스크톱 그림을 받지 않게)
const VIEWS = {
  desktop: lazy(() => import('./screen/view-d')),
  tablet: lazy(() => import('./screen/view-t')),
  phone: lazy(() => import('./screen/view-m')),
};

// [파일 불러오기]·[이 시나리오 내려받기]의 코드(해독·생성기·apache-arrow)와 불러온 파일의 재생 화면은 단추를 누를 때만 받는다(계획 §16.3)
const FileReplay = lazy(() => import('./screen/file-replay'));
const scenarioFileIo = () => import('./lib/forensics/scenario-file-io');

export function App() {
  const search = useSearch();
  const { layout, xl } = useLayout();
  const source = parseSource(search);
  // 휴대폰 보드(SCR-069-m)는 자리가 없는 상태(후보 고름·복사 방식 등)를 빼고 그 상태는 기본 상태 '재생'으로 그린다
  const boardStates = statesFor(source, layout);
  const state = resolvePreviewState(search, boardStates, DEFAULT_STATE);
  const theme = new URLSearchParams(search).get('theme') === 'light' ? 'light' : 'dark';
  useEffect(() => {
    document.body.classList.add('pk');
    document.body.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const [speed, setSpeed] = useState<Speed>('×1');
  const close = useCallback(() => goState(undefined), []);
  const files = useScenarioFile(state, search);
  const ctl = useMemo<ReplayControls>(
    () => ({
      play: () => goState(undefined),
      pause: () => goState('일시정지'),
      speed,
      setSpeed,
      togglePick: () => goState(state === '시나리오 고르기' ? undefined : '시나리오 고르기'),
      regenerate: () => goState('만드는 중'),
      ...files.controls,
    }),
    [speed, state, files.controls],
  );

  // 바깥 틀은 보드 루트(pk dark, 세로 flex, 바닥 색)와 같다. 데스크톱 오른쪽 패널은 xl 460(보드), lg 1280~1439에서는 400으로 줄인다(d5 §7.17 lg)
  const rootStyle = {
    display: 'flex',
    flexDirection: 'column',
    minHeight: '100vh',
    background: 'var(--surface-basement)',
    position: 'relative',
    '--fx-panel': xl ? '460px' : '400px',
  } as CSSProperties;

  const View = VIEWS[layout];

  return (
    <ReplayProvider value={ctl}>
      <div style={rootStyle}>
        <SkipToMain />
        <Suspense
          fallback={
            <p className="t-sm muted" role="status" style={{ padding: 20 }}>
              화면을 불러오는 중입니다…
            </p>
          }
        >
          <View state={state} close={close} source={source} showBoard={files.opened === null} />
        </Suspense>
        {openedBody(files.opened)}
        {/* [파일 불러오기]가 여는 고르기 창. .arrow 하나만 고르게 하지만 거름일 뿐이고 막는 것은 loadScenarioFile이다(정본 §4.2) */}
        <input ref={files.inputRef} type="file" accept=".arrow" hidden onChange={files.onFilePicked} />
      </div>
      {import.meta.env.DEV ? (
        <>
          {/* 이 데모는 다크가 처음 값이라 baseTheme을 준다(테마 링크가 라이트로 보기·다크로 보기를 바르게 고른다) */}
          <StateSwitcher path="/" states={boardStates} current={state} baseTheme="dark" keep={{ theme: theme === 'light' ? 'light' : undefined, source: sourceParam(source) }} />
          <DevSourceLinks search={search} current={source} />
        </>
      ) : null}
    </ReplayProvider>
  );
}

/** 불러온 파일의 결과. 재생할 세션이거나 거절 이유 한 줄이고 화면 메모리에만 둔다(주소·브라우저 저장소·로그에 남기지 않는다, 정본 §2.1) */
type OpenedFile = { kind: 'replay'; session: ReplaySession } | { kind: 'reject'; reason: string };

type FileControls = Pick<ReplayControls, 'openFile' | 'downloadScenario' | 'busy' | 'seed' | 'setSeed' | 'seedInvalid' | 'seedRef'>;

/** 무거운 계산 앞에 한 프레임 쉬어 막힌 단추(disabled·aria-busy)가 먼저 그려지게 한다(계획 §16.2 3) */
function afterPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

/**
 * 시험·시연 빌드의 두 파일 단추(정본 §2.1 '시험·시연 빌드의 파일 단추').
 * 내려받기는 머리에 보이는 프리셋(state)과 시드 칸의 글로 만들고, 불러오기는 고른 파일 하나를 검증해 재생하거나 거절한다.
 * 만들거나 읽는 동안에는 두 단추를 막고, 시나리오를 다시 고르거나 다시 만들면(주소의 검색 값이 바뀜) 불러온 파일을 지운다.
 */
function useScenarioFile(state: string, search: string) {
  const inputRef = useRef<HTMLInputElement>(null);
  const seedRef = useRef<HTMLInputElement>(null);
  // 상태(busy)는 다음 그리기에야 단추를 막는다. 연달아 누른 두 번째 누름은 이 ref가 막는다
  const busyRef = useRef<FileBusy>(null);
  const [busy, setBusy] = useState<FileBusy>(null);
  const [seed, setSeedText] = useState(BOARD_SEED);
  const [seedInvalid, setSeedInvalid] = useState(false);
  const [opened, setOpened] = useState<OpenedFile | null>(null);
  // 검색 값이 바뀔 때마다 오른다. 읽는 도중 시나리오를 바꾸면 늦게 온 결과를 버린다
  const searchEpoch = useRef(0);

  useEffect(() => {
    searchEpoch.current += 1;
    setOpened(null);
  }, [search]);

  const whileBusy = useCallback(async (kind: Exclude<FileBusy, null>, task: () => Promise<void>) => {
    if (busyRef.current !== null) return;
    busyRef.current = kind;
    setBusy(kind);
    try {
      await afterPaint();
      await task();
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  }, []);

  const setSeed = useCallback((next: string) => {
    setSeedText(next);
    setSeedInvalid(false);
    seedRef.current?.setCustomValidity('');
  }, []);

  const downloadScenario = useCallback(() => {
    void whileBusy('download', async () => {
      const io = await scenarioFileIo();
      const made = io.scenarioDownload(io.boardPreset(state), seed);
      if (made.ok) {
        saveFile(made.name, made.bytes);
        return;
      }
      // 틀린 시드: 만들지 않고 시드 칸을 틀림으로 표시하고 생성기 문구를 브라우저 기본 검사 문구로 보인다(새 띠는 만들지 않는다)
      setSeedInvalid(true);
      const field = seedRef.current;
      field?.setCustomValidity(made.message);
      field?.reportValidity();
      field?.focus();
    });
  }, [whileBusy, state, seed]);

  const openFile = useCallback(() => inputRef.current?.click(), []);

  const onFilePicked = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      // 값을 비워야 같은 파일을 곧바로 다시 골라도 change가 온다
      input.value = '';
      if (file === undefined) return;
      const epoch = searchEpoch.current;
      void whileBusy('load', async () => {
        // 앞서 연 파일의 세션을 먼저 놓아 두 파일을 함께 들고 있지 않는다
        setOpened(null);
        const io = await scenarioFileIo();
        const result = await io.loadScenarioFile(file);
        if (epoch !== searchEpoch.current) return;
        setOpened(result.ok ? { kind: 'replay', session: result.session } : { kind: 'reject', reason: result.reason });
      });
    },
    [whileBusy],
  );

  const controls = useMemo<FileControls>(
    () => ({ openFile, downloadScenario, busy, seed, setSeed, seedInvalid, seedRef }),
    [openFile, downloadScenario, busy, seed, setSeed, seedInvalid],
  );
  return { controls, opened, inputRef, onFilePicked };
}

/** 불러온 파일이 있으면 보드 본문 대신 머리 아래에 그린다. 재생 화면을 받는 동안에도 머리는 남긴다 */
function openedBody(opened: OpenedFile | null): ReactNode {
  if (opened === null) return undefined;
  if (opened.kind === 'reject') return <FileRejectMain reason={opened.reason} />;
  return (
    <Suspense
      fallback={
        <p className="t-sm muted" role="status" style={{ padding: 20 }}>
          재생 화면을 불러오는 중입니다…
        </p>
      }
    >
      <FileReplay session={opened.session} />
    </Suspense>
  );
}

/** 원천 바꿔 보기(개발용). 정본은 연 길이 원천을 정하고 화면 안에서 바꾸지 못하므로(CMP-082) 운영 묶음에는 없다 */
function DevSourceLinks({ search, current }: { search: string; current: Source }) {
  return (
    <nav aria-label="원천 바꿔 보기 · 개발용" className="row" style={{ position: 'fixed', left: 12, bottom: 12, zIndex: 2147483000, gap: 6 }}>
      {SOURCES.map((s) => (
        <a key={s} className="chip chip-sm" href={sourceSearch(search, s) || '/'} aria-current={s === current ? 'true' : undefined} style={s === current ? { fontWeight: 700 } : undefined}>
          {s === current ? '● ' : ''}
          {sourceParam(s) ?? '합성'}
        </a>
      ))}
    </nav>
  );
}

/** 본문 바로가기(보드의 sr-only 링크). 초점을 받으면 보이게 한다(WCAG 2.4.1·2.4.7) */
function SkipToMain() {
  const [shown, setShown] = useState(false);
  return (
    <a
      className={shown ? 'btn btn-primary btn-sm' : 'sr-only'}
      href="#main"
      style={shown ? { position: 'absolute', left: 8, top: 8, zIndex: 200 } : undefined}
      onFocus={() => setShown(true)}
      onBlur={() => setShown(false)}
    >
      본문 바로가기
    </a>
  );
}
