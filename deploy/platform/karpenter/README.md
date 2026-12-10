# Karpenter NodePool·EC2NodeClass 설정(F-09-10, OPS-430)

- **정본**: `docs/infra-handover.md` §3.1 노드 풀, `docs/devops.md` §8.2(중단 예산)·§8.3(drift 정비 시간), `docs/infra.md` §4·§5.
- **이 폴더가 하는 것**: `nodepools.yaml`의 NodePool 넷(`hotpath`·`general`·`data`·`observability`)과 `ec2nodeclass.yaml`의 `EC2NodeClass default`. 구매 방식·아키텍처·인스턴스 계열·AZ·중단 예산·AMI·루트 볼륨을 정적으로 적는다. `application.yaml`이 이 둘만 ArgoCD로 적용한다.
- **이 폴더가 하지 않는 것**: Karpenter 컨트롤러 설치와 컨트롤러 IAM은 T4(플랫폼 애드온) 몫이다. 실제 클러스터 적용·노드 기동·비용 측정도 T4다(미실행).

## Terraform 계약

`EC2NodeClass default`의 `role`과 `subnetSelectorTerms`·`securityGroupSelectorTerms` 태그는 `infra/stacks/staging/karpenter.tf`가 만든다. 이 파일이 계획에서 Terraform BAT-076 계약으로 두었던 자리를 채운다.

| Terraform 출력 | 쓰는 곳 |
| --- | --- |
| `karpenter_node_role_name` = `peaket-staging-karpenter-node` | `EC2NodeClass.spec.role` |
| `karpenter_discovery_tag` = `peaket-staging` | `EC2NodeClass.spec.subnetSelectorTerms`·`spec.securityGroupSelectorTerms`의 `karpenter.sh/discovery` |

Terraform은 노드 IAM 역할·인스턴스 프로파일·EKS 접근 항목을 만들고, 받은 사설 서브넷과 노드 보안 그룹에 `karpenter.sh/discovery` 태그를 붙인다. `var.enable_karpenter`가 기본 `false`라 실제 AWS 자원은 T4에서 켠다. `var.karpenter_node_security_group_id`를 비우면 보안 그룹 태그가 없어 노드가 뜨지 않는다.

Karpenter 컨트롤러가 없거나 EC2NodeClass·IAM·태그 가운데 하나라도 없으면 NodePool은 있어도 Karpenter가 노드를 만들지 못한다. 그때 노드가 모자라면 파드가 `Pending`에 남는다. 실제 적용 순서는 [RB-02](../../../docs/runbooks/RB-02.md)의 즉시 조치 1과 `docs/infra-handover.md` §3.1을 따른다.

## 남은 위험

- **풀 분리**: NodePool만으로 워크로드가 풀별로 갈리지 않는다. 지금 워크로드는 `karpenter.sh/capacity-type: on-demand`만 선택한다. `peaket.io/pool` 선택자는 측정 뒤 후속이다.
- **Spot**: 이 기능은 전부 온디맨드다. 정본이 허용하는 notify 워커·원본 적재 작업자 Spot은 워크로드 toleration 배선이 없어 켜지 않았다.
- **한도**: `data`·`observability`의 `limits`는 기존 ResourceQuota의 125%다. ResourceQuota 숫자 자체가 [가정]이므로 한도도 [가정]이다. `hotpath`·`general`은 정본에 한도 숫자가 없어 `limits`를 두지 않았다.
- **중단 예산**: 모든 풀에 drift 사유 `nodes: "0"`, UTC `0 21 * * *`, `duration: 22h`를 건다. Karpenter 예산 크론은 UTC만 받는다.
- **AMI**: `al2023@latest`는 스테이징용이다. 운영은 판을 고정하고, 새 AMI는 데모·스테이징에서 먼저 본다(docs/devops.md §8.3).
