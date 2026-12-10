# infra/modules/db-secrets — 저장소 비밀 교대 교체(T3)

F-09-4(HOT-440)의 Secrets Manager 교체 설정이다. 정본은 `docs/devops.md` §8.3·D-T34, `docs/security/asvs/delivery.md` 13.3.4, `docs/security/secrets-and-keys.md` 관리 규칙 1·6·9다.

- **원천**: `secrets-plan.json`. 서비스 DB 여섯(purchase·payment·ticket·ops·identity·core)의 교대 사용자(`<서비스>_app`·`<서비스>_app_clone`), 30일 교체, `cron(0 19 * * ? *)`(UTC 19:00 = KST 04:00), 정비 창 `04:00-06:00 Asia/Seoul`.
- **만드는 것**: Secrets Manager 비밀 여섯(이름 `peaket/<환경>/db/<DB>-app`), 교체 Lambda 실행 역할·최소 권한, Lambda( zip을 올렸을 때만), 교체 일정·`lambda:InvokeFunction` 권한.
- **만들지 않는 것**: 비밀 값(`aws_secretsmanager_secret_version`). 첫 판은 T4에서 소유자·부트스트랩이 넣는다. 실제 apply·Aurora 연결은 **T4(미실행)**다.
- **검사**: `node tools/ci/platform-security.mjs secrets`(계획·HCL)와 `node --test tools/ci/f09-4-t3.test.mjs`(30일·04:00 KST·교대 사용자·음성). `terraform validate`는 `infra/modules/db-secrets`에서 돈다.
