// 클러스터 없이 컨테이너만으로 도는 훈련의 공용 부품: 이 실행이 만든 자원만 쓰고 지운다.
// 이름 접두사와 꼬리표가 둘 다 맞아야 지운다. 이미지는 받지 않고, 호스트 포트와 호스트 폴더를 쓰지 않는다.
import { execFileSync } from 'node:child_process';

const RUN_ID = /^[a-z0-9][a-z0-9-]{3,30}$/;
export const errorText = (e) => (e instanceof Error ? e.message : String(e));
/** 도구의 오류 글과 표준 오류의 끝부분 */
export const failureText = (e) => [errorText(e).split('\n')[0], String(e?.stderr ?? '').trim().slice(-400)].filter(Boolean).join(' / ');

/** 실제 docker 호출. 시험은 가짜를 넘긴다 */
export function dockerRunner(exec = execFileSync) {
  return (args, o = {}) =>
    String(exec('docker', args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...o }) ?? '');
}

/** 지워도 되는 자원인가 */
export function assertOwned(kind, runId, name, labelValue) {
  if (!RUN_ID.test(String(runId)) || !String(name).startsWith(`${kind.prefix}${runId}-`)) throw new Error(`이 실행의 자원이 아니다(이름): ${name}`);
  if (labelValue !== runId) throw new Error(`이 실행의 자원이 아니다(꼬리표): ${name}`);
}

/**
 * 훈련 종류 하나의 컨테이너 무대.
 * @param {{ prefix: string, label: string }} kind @param {string} runId @param {ReturnType<typeof dockerRunner>} docker
 */
export function containerStage(kind, runId, docker) {
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error('실행 ID는 소문자·숫자·- 4~31자다');
  const nameOf = (part) => `${kind.prefix}${runId}-${part}`;
  const label = ['--label', `${kind.label}=${runId}`];
  const lines = (s) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const listed = () => {
    const filter = ['--filter', `label=${kind.label}=${runId}`];
    return {
      containers: lines(docker(['ps', '-a', ...filter, '--format', '{{.Names}}'])),
      volumes: lines(docker(['volume', 'ls', ...filter, '--format', '{{.Name}}'])),
      networks: lines(docker(['network', 'ls', ...filter, '--format', '{{.Name}}'])),
    };
  };
  return {
    nameOf,
    listed,
    network() {
      // internal: 바깥 인터넷과 이어지지 않는다
      docker(['network', 'create', '--internal', ...label, nameOf('net')]);
      return nameOf('net');
    },
    /** 컨테이너 하나. 네트워크를 주지 않으면 아무 데도 이어지지 않는다 */
    run({ part, image, network, alias, env = [], volumes = [], command = [], user, detach = true, memory = '512m', input, files = [] }) {
      const args = [files.length ? 'create' : 'run', '--pull', 'never', '--name', nameOf(part), ...label, '--memory', memory, '--cpus', '1', '--network', network ?? 'none'];
      if (alias) args.push('--network-alias', alias);
      if (!files.length) args.push(detach ? '-d' : '--rm');
      if (input !== undefined) args.push('-i');
      if (user) args.push('--user', user);
      for (const e of env) args.push('-e', e);
      for (const [vol, at] of volumes) {
        if (!vol.startsWith(nameOf(''))) throw new Error(`이 실행의 볼륨이 아니다: ${vol}`);
        args.push('-v', `${vol}:${at}`);
      }
      const made = docker([...args, image, ...command], input === undefined ? {} : { input });
      if (!files.length) return made;
      // 넣을 파일이 있으면 만들고, 넣고, 켠다(호스트 폴더를 붙이지 않는다)
      for (const [from, to] of files) docker(['cp', from, `${nameOf(part)}:${to}`]);
      return docker(['start', nameOf(part)]);
    },
    volume(part) {
      docker(['volume', 'create', ...label, nameOf(part)]);
      return nameOf(part);
    },
    /** 이 실행이 만든 것만 지우고 남은 것이 없는지 다시 읽는다. 여러 번 불러도 된다 */
    cleanup() {
      const problems = [];
      const drop = (names, args) => {
        for (const name of names) {
          try {
            assertOwned(kind, runId, name, runId);
            docker([...args, name]);
          } catch (e) {
            problems.push(errorText(e));
          }
        }
      };
      const found = listed();
      drop(found.containers, ['rm', '-f', '-v']);
      drop(found.volumes, ['volume', 'rm']);
      drop(found.networks, ['network', 'rm']);
      const left = Object.values(listed()).flat();
      return { cleaned: left.length === 0, left, problems };
    },
  };
}

/** 조건이 설 때까지 기다린다. 마지막 오류를 까닭에 싣는다 */
export async function until(what, limitMs, probe, { now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const deadline = now() + limitMs;
  let last = '';
  for (;;) {
    try {
      if (await probe()) return;
    } catch (e) {
      last = failureText(e);
    }
    if (now() >= deadline) throw new Error(`${what}: ${limitMs / 1000}초 안에 되지 않았다${last ? ` (${last.slice(0, 200)})` : ''}`);
    await sleep(300);
  }
}

/** 판정 하나를 모은다: 확인 못 한 것은 '판정 못 함', 확인했는데 틀린 것은 '미달' */
export function verdictOf({ unknown, failed }) {
  if (failed.length) return { verdict: '미달', reasons: [...failed, ...unknown] };
  if (unknown.length) return { verdict: '판정 못 함', reasons: unknown };
  return { verdict: '통과', reasons: [] };
}

/** 컨테이너 훈련 명령의 공통 끝: 결과 파일을 쓰고 끝 코드를 준다. Ctrl+C로 끊어도 만든 것을 지운다 */
export async function runContainerDrill({ name, argv, stageOf, execute }) {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join, resolve } = await import('node:path');
  const valueOf = (flag) => {
    const i = argv.indexOf(flag);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (!v || v.startsWith('--')) throw new Error(`${flag}에는 값이 필요하다`);
    return v;
  };
  const cleanupId = valueOf('--cleanup');
  if (cleanupId) {
    const r = stageOf(cleanupId).cleanup();
    console.log(JSON.stringify(r));
    return r.cleaned ? 0 : 3;
  }
  const runId = valueOf('--run-id') ?? `r${Date.now().toString(36)}`;
  const outDir = resolve(valueOf('--out') ?? join('.cache', 'peaket-gameday', `${name}-${runId}`));
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      console.error(JSON.stringify(stageOf(runId).cleanup()));
      process.exit(130);
    });
  }
  const result = await execute({ runId, log: (s) => console.log(`- ${s}`) });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}-run.json`), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`판정: ${result.verdict}${result.reasons.length ? `\n${result.reasons.map((r) => `- ${r}`).join('\n')}` : ''}\n${outDir}`);
  return { 통과: 0, 미달: 1, '판정 못 함': 2 }[result.verdict];
}
