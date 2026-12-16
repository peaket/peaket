// 포트: 회차 규모 올리기 '간격 예외'의 commander 재인증 확인(ADR-0078 결정 1, docs/security/authz-matrix.md §6).

export interface ScaleChangeReauth {
  /**
   * 재인증 토큰이 이 계정·세션의 관제 운영 명령 재인증이면 true다. 토큰은 확인하는 순간 쓰인다(한 번만 통한다).
   * 없거나 틀리거나 이미 쓴 토큰은 false다. 공개키 묶음·한 번 쓰기 저장소 장애로 확인하지 못하면 던진다(통과도 거절도 아니다).
   */
  verify(token: string | undefined, o: { accountId: string; sessionId: string }): Promise<boolean>;
}

export const SCALE_CHANGE_REAUTH = Symbol('SCALE_CHANGE_REAUTH');
