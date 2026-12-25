# 저장소용 사설 인증 기관

ClickHouse 서버의 TLS 인증서를 내는 PEAKET 전용 인증 기관(인증서가 진짜라고 보증하는 곳)이다. 고른 까닭은 [ADR-0577](../../../docs/adr/0577-private-ca-for-clickhouse.md)에 있다. 아직 어느 클러스터에도 올리지 않았다.

| 이름 | 무엇 | 어디 |
| --- | --- | --- |
| Secret `peaket-store-ca` | 인증 기관의 인증서와 개인키 | `data`에만 |
| Secret `clickhouse-tls`·`clickhouse-access-log-tls` | 서버 인증서와 개인키. ClickHouse 파드만 붙인다 | `data` |
| ConfigMap `peaket-store-ca`(칸 `ca.crt`) | 인증 기관의 공개 인증서. 비밀이 아니다 | 클라이언트가 있는 `core`·`data`·`observability`·`otel`·`platform` |

## 처음 올릴 때

1. cert-manager가 돌고 있는지 확인하고 `application.yaml`을 싣는다. Certificate 셋이 모두 `Ready`여야 한다.
2. 공개 인증서만 꺼낸다. `tls.key`는 꺼내지 않는다.

   ```bash
   kubectl -n data get secret peaket-store-ca -o jsonpath='{.data.ca\.crt}' | base64 -d > ca.crt
   ```

3. `ca.crt`로 다섯 네임스페이스에 ConfigMap `peaket-store-ca`를 만든다. 환경 값 폴더(`deploy/envs/<환경>/`)에 커밋해 검토를 거친다.
4. ClickHouse 두 서버가 위 Secret을 붙이고 TLS 포트(8443·9440)만 연다. 그 뒤 클라이언트를 올린다. ConfigMap이 없으면 클라이언트 파드는 뜨지 않는다.

## 갱신

- 서버 인증서는 90일이고 30일 남으면 저절로 바뀐다. ClickHouse가 새 파일을 다시 읽는지는 배포 때 확인한다.
- 인증 기관 인증서는 5년이고 같은 키로 갱신한다. 새 `ca.crt`를 ConfigMap에 넣는다. 앞 인증서가 끝나기 전이면 연결이 끊기지 않는다.
- 키가 새어 나갔거나 키를 바꿀 때: 새 인증 기관의 `ca.crt`를 앞 것 뒤에 이어 붙인 ConfigMap으로 클라이언트를 모두 다시 띄운다 → 서버 인증서를 새 기관에서 받는다 → 앞 인증서를 ConfigMap에서 뺀다.
