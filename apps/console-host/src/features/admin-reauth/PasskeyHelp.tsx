// 패스키가 없어 재인증을 마치지 못하는 사람을 내 계정의 패스키 등록으로 잇는 안내(D25-30).
// 새 탭으로 연다: 하던 승인과 적은 글이 이 탭에 그대로 남아, 등록한 뒤 돌아와 이어 할 수 있다.
export const PASSKEY_SECTION_ID = 'passkeys';

export function PasskeyHelp({ children }: { children: string }) {
  return (
    <p className="t-xs muted">
      {children}{' '}
      <a href={`/me#${PASSKEY_SECTION_ID}`} target="_blank" rel="noopener">
        내 계정에서 패스키 등록(새 탭)
      </a>
      을 마친 뒤 이 탭에서 다시 시도해 주세요.
    </p>
  );
}
