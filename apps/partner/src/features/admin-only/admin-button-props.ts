// 이유 글을 버튼 옆이 아니라 화면의 배너에 두는 관리자 전용 버튼의 속성(d5 §3.2).
// 실무자에게는 숨기지 않고 aria-disabled로 끄며 배너(reasonId)를 가리킨다. 이유 글을 버튼 옆에 두려면 AdminOnly를 쓴다.
export function adminButtonProps(isMember: boolean, reasonId: string, button: { onClick: () => void; disabled?: boolean; describedBy?: string }) {
  if (isMember) return { 'aria-disabled': true, 'aria-describedby': reasonId } as const;
  return { onClick: button.onClick, disabled: button.disabled, 'aria-describedby': button.describedBy };
}
