// SCR-024 명단 올리기의 칸 검사(openapi createPartnerSaleEligibilityList의 본문 상한과 같다).
export interface UploadDraft {
  key: string;
  name: string;
  file: File | null;
}
export type UploadField = keyof UploadDraft;
export type UploadErrors = Partial<Record<UploadField, string>>;

const KEY = /^[a-z0-9-]{3,32}$/;
const NAME_MAX = 40;
const FILE_MAX_BYTES = 8 * 1024 * 1024;

export function uploadErrorsOf({ key, name, file }: UploadDraft): UploadErrors {
  const errors: UploadErrors = {};
  if (!KEY.test(key)) errors.key = '명단 키는 영문 소문자·숫자·하이픈으로 3~32자를 적어 주세요';
  const length = [...name.trim()].length;
  if (length === 0) errors.name = '명단 이름을 적어 주세요';
  else if (length > NAME_MAX) errors.name = `명단 이름은 ${NAME_MAX}자까지 적을 수 있습니다`;
  if (file === null) errors.file = '올릴 명단 파일을 골라 주세요';
  else if (file.size > FILE_MAX_BYTES) errors.file = '명단 파일은 8MB까지 올릴 수 있습니다';
  return errors;
}
