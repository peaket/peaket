# deploy/envs/demo

아직 데모 승격 값이 없다. 첫 출시 후보를 GHCR에 게시한 뒤 `promote` 워크플로가 이 폴더에 `<서비스>.yaml`(`name`·`image.digest`·`env.PEAKET_ENV: demo`·`diagnose.bucket`)을 만든다.

- `gitops-check`는 값 파일이 없으면 `signature` 검사를 '아직 승격 없음'으로 건너뛰고 성공한다(조용한 통과가 아니라 까닭을 남긴다, D-T32 ③).
- 데모 오버레이는 `ghcr.io/peaket/`의 서명된 다이제스트를 끌어오기 비밀 없이 받는다(D-T33 ①·③, docs/devops.md §5.1).
- 데모 입장 정책은 감사(Audit) 모드다(`deploy/policies/kyverno/envs/demo`).
- `seed/base.yaml`은 클라우드·로컬 데모가 함께 쓰는 기본 합성 시드다(BAT-087). 적용기는 `tools/local/demo-seed.mjs`이고, 공연·회차·좌석맵·기기·판매 승인은 공개·관리 API로만 넣는다. 첫 관리자·promoter만 부트스트랩 예외이며 감사 기록이 남지 않는다. 값은 `docs/design/d5-screen-blueprint.md` §10.3을 가리킨다.
- **로컬 데모 전용 예외(직접 SQL, 감독 결정 2026-11-20·BAT-087 고침)**: 파트너 공연 목록·상세, 파트너 스태프 초대·목록 API는 아직 core-svc에 없다(HOT-260·R-548). 그래서 로컬 `demo-seed --apply`만 ① 공연장(`place`) 행과 스태프 배정(`staff_assignment`)을 직접 SQL로 넣고 ② 기존 공연·회차·스태프를 찾는 읽기를 직접 SQL로 한다. 공연·회차·좌석맵·기기는 공개·관리 API로만 만들어 감사 기록·Outbox를 남긴다(계획 M8). 이 예외는 로컬 데모에만 쓰고 클라우드·운영 경로에는 쓰지 않는다. 파트너 판매 심사 제출은 BAT-616이 만든 `POST /v1/partner/productions/{productionId}/sale-review`를 쓴다.
- 로컬 데모의 값 파일은 여기가 아니라 `deploy/envs/local/demo/`에 둔다(`PEAKET_ENV: local`, `peaket/<워크로드>:demo`). 이 폴더의 `<서비스>.yaml`은 첫 출시 뒤 서명 다이제스트를 받는 클라우드 경로다.
- **알림(F-06-6, ADR-0420 결정 1·6·8)**: 데모 값이 알림 발송을 켤 때는 `core-notify-sender`의 ExternalSecret에 허용 목록 행 `PEAKET_NOTIFY_TEST_ALLOWLIST ← notify/test-allowlist`를 더하고, `deploy/demo/cloud-plan.yaml`의 `notify.enabled`를 켠 뒤 `node tools/local/demo.mjs cloud-plan --check`로 알림 상한 비용까지 예산 안인지 본다. 목록이 없거나 켠 채널(메일·문자)을 덮지 않으면 core-svc가 시작하지 않는다. 차례는 `docs/runbooks/F-06-6-notify-providers.md` §6이다.
- **2026-12-16 상태(INF-050-2026-12-16)**: 아직 서명된 출시 후보 승격 값(`<서비스>.yaml`)이 없다. 확인한 막힘: ① `v1.0.0` main push CI(`48641481485`)의 이미지 게시 여섯이 GHCR 403으로 실패했고 `release/1.0.0`은 게시하지 않는다(게시는 `develop`·`main` 푸시만). ② 최신 `develop` CI(`49635345180`, `858db705a`)는 여섯 이미지(`bundle`·`ops-svc`·`pg-simulator`·`inv-forensics`·`v0-monolith`·`example-svc`)를 서명 게시했지만 출시 후보가 아니고, 데모가 쓰는 열세 이미지 가운데 열(새 서비스 다섯·앱 다섯)은 CI 이미지 행렬에 없어 게시되지 않는다. ③ 익명 GHCR 토큰은 확인한 `peaket/*` 열여섯 이름 모두 403 DENIED이고 공개 패키지 페이지는 404라 공개 패키지가 아니다(`docs/review/measurements/BAT-085-ghcr.md`의 첫 푸시 기본 비공개와 같다). `image.pullSecrets: false` 전제와 어긋나므로 소유자가 패키지를 공개로 바꾸고 출시 후보를 게시·승격하기 전에는 이 폴더의 값·다이제스트를 채우지 않는다. 기록: `docs/review/plans/INF-050-2026-12-16.md`.
