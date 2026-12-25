# ADR-0577: ClickHouse 인증서는 저장소용 사설 인증 기관이 낸다(2026-12-25)

- **상태**: 채택(2026-12-25, 소유자 답 바6). [ADR-0053](0053-crypto-hardening-pseudonyms-webhooks-stores-runbook-audit.md) 결정 9(ClickHouse는 TLS 포트만 연다)와 [ADR-0144](0144-edge-load-balancer-shared-fate-separation-and-failure-response.md) 결정 9(인증서 발급처)를 채운다.
- **관련**: [docs/infra.md](../infra.md) §9 '인증서 라이프사이클', [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md)
- **관련 ID**: INF-020, `[ASVS v5.0.0-12.3.4]`

## 맥락

- ClickHouse는 서비스 메시(서비스끼리의 통신을 저절로 암호화하는 층) 밖에 있다. 그래서 자기 인증서가 있어야 한다.
- 클라이언트는 이미 TLS 포트로 붙고 인증서를 확인하도록 되어 있었다. 그런데 누가 인증서를 낼지, 클라이언트가 무엇을 믿을지가 없어 그대로 올리면 연결이 모두 실패한다.
- 공인 인증 기관은 클러스터 안에서만 쓰는 이름(`clickhouse.data.svc`)에 인증서를 내주지 않는다.

## 결정

1. **저장소용 사설 인증 기관을 따로 둔다.** cert-manager가 관리하고 `data` 네임스페이스 안에서만 인증서를 낼 수 있다. 메시 CA와 나눈 것은 한쪽 키가 새도 다른 쪽이 안전하게 하려는 것이다.
2. **서버 인증서는 둘이다.** 분석 저장소 `clickhouse`와 법정 접속기록 저장소 `clickhouse-access-log`다. 90일짜리이고 30일 남으면 새 키로 바꾼다 [가정].
3. **클라이언트에는 공개 인증서만 준다.** ConfigMap `peaket-store-ca`로 붙인다. 개인키는 `data` 밖으로 나가지 않는다. 인증서 확인을 끄지 않는다.
4. **인증 기관은 같은 키로 갱신한다.** 5년 [가정]짜리다. 갱신해도 클라이언트가 가진 앞 인증서로 확인되어 끊기지 않는다. 키를 바꿀 때는 두 벌을 함께 믿게 한 뒤 바꾼다.
5. **접속기록 저장소의 이름을 하나로 맞춘다.** 수집기는 `clickhouse-access-log`에 넣는데 하루 사본 작업은 `clickhouse`에서 읽게 되어 있었다. 정본은 두 저장소가 다른 서버라고 정하므로 사본 작업의 주소를 고친다.

## 보지 않은 것

- 클러스터에 올리지 않았다. 실제 연결, ClickHouse가 바뀐 인증서를 다시 읽는지, Grafana 데이터 소스가 이 CA로 붙는지는 배포할 때 확인한다.
- 복제본끼리 쓰는 이름은 ClickHouse를 배포할 때 인증서에 더한다.

## 버린 것

- **메시의 중간 CA를 함께 씀**: istiod가 쥔 키를 cert-manager에도 주어야 한다.
- **AWS Private CA**: 달마다 비용이 든다. 쓰는 곳이 서버 둘뿐이다.
- **공개 인증서를 저절로 나눠 주는 도구(trust-manager)**: 새 설치물이 하나 는다. 5년에 한 번 바뀌는 파일이라 커밋으로 충분하다.
