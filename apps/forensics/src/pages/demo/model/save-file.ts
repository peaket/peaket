// 시험·시연 빌드의 [이 시나리오 내려받기]: 만든 바이트를 브라우저 내려받기로 넘긴다(정본 §5.3, ASVS 5.4.1 이름은 앱이 정한다).
// 내려받기 호출은 이 파일에만 둔다. 운영 화면(src/operating)은 내려받기를 쓰지 않는다(F-04-16 FX-T10 ④).
const ARROW_FILE_TYPE = 'application/vnd.apache.arrow.file';
/** 누른 직후 Blob 주소를 지우면 Firefox에서 내려받기가 끊길 수 있어 조금 뒤에 지운다 */
const REVOKE_DELAY_MS = 10_000;

export function saveFile(name: string, bytes: Uint8Array): void {
  // Blob은 공유 메모리(SharedArrayBuffer) 위의 보기를 받지 않는다. 쓰기 함수(tableToIPC)의 반환 형이 그 둘을 가르지 않아 복사본으로 넘긴다
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: ARROW_FILE_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
