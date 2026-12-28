// SCR-032 등록 창에 적은 것을 계약 본문으로. 한 창에서 등록 종류를 바꿔도 적은 칸이 남게 세 종류가 같은 입력을 나눠 쓴다.
import { fromKstInput } from '@/shared/lib/kst-input';
import { SUBJECT_KIND_LABELS } from './compliance';

export type RegisterForm = Readonly<Record<string, string>>;
export type RegisterChecks = Readonly<Record<string, boolean>>;

const ITEM_PREFIX = 'item:';
/** 자료 항목의 체크 칸 이름 */
export const itemCheck = (item: string): string => `${ITEM_PREFIX}${item}`;

/** 대상자 종류의 체크 칸과 글 칸 이름 */
export const subjectField = (kind: string): string => `subjects:${kind}`;
/** 손대지 않은 창은 계정 ID를 묻는다 */
export const isSubjectKindOn = (checks: RegisterChecks, kind: string): boolean => checks[subjectField(kind)] ?? kind === 'ACCOUNT_ID';

/** 칸에 적은 KST 시각 → ISO. 기기의 시간대가 한국이 아니어도 적은 그대로 보낸다 */
const iso = (v: string | undefined): string => fromKstInput(v ?? '') ?? '';
const lines = (v: string | undefined): string[] => (v ?? '').split(/\n+/).map((x) => x.trim()).filter(Boolean);

/** 기관 종류를 손대지 않았을 때의 값. 창이 보이는 값과 보내는 값이 같아야 한다 */
export const requesterOf = (form: RegisterForm): string => form.requester ?? 'AGENCY';

export const dataRequestDraftOf = (form: RegisterForm, checks: RegisterChecks) => ({
  requester: requesterOf(form),
  agencyName: form.agencyName ?? '',
  kind: form.kind ?? 'CDR',
  receivedAt: iso(form.receivedAt),
  dueAt: iso(form.dueAt),
  legalBasis: form.legalBasis ?? '',
  purpose: form.purpose ?? '',
  subjects: Object.keys(SUBJECT_KIND_LABELS)
    .filter((kind) => isSubjectKindOn(checks, kind))
    .flatMap((kind) => lines(form[subjectField(kind)]).map((value) => ({ kind, value }))),
  dataItems: Object.entries(checks).filter(([k, v]) => v && k.startsWith(ITEM_PREFIX)).map(([k]) => k.slice(ITEM_PREFIX.length)),
  ...(iso(form.periodFrom) ? { periodFrom: iso(form.periodFrom) } : {}),
  ...(iso(form.periodTo) ? { periodTo: iso(form.periodTo) } : {}),
  ...(form.note?.trim() ? { note: form.note.trim() } : {}),
  checklist: {
    legalBasisChecked: checks.legalBasisChecked === true,
    purposeChecked: checks.purposeChecked === true,
    scopeChecked: checks.scopeChecked === true,
    dueChecked: checks.dueChecked === true,
    courtWarrantAttached: checks.courtWarrantAttached === true,
  },
  ...(checks.emergency === true ? { emergency: { basis: form.emergencyBasis ?? 'LIFE_THREAT', letterChecked: checks.letterChecked === true, identityChecked: checks.identityChecked === true } } : {}),
});

export const noticeDraftOf = (form: RegisterForm) => ({
  requester: requesterOf(form),
  agencyName: form.agencyName ?? '',
  receivedAt: iso(form.receivedAt),
  deadline: form.deadline ?? 'H24',
  reviewIds: [...new Set((form.reviewIds ?? '').split(/[\s,]+/).filter(Boolean))],
  summary: form.summary ?? '',
});

export const incidentDraftOf = (form: RegisterForm, checks: RegisterChecks) => ({
  kind: form.kind ?? 'INTRUSION',
  awareAt: iso(form.awareAt),
  ...(form.affectedCount ? { affectedCount: Number(form.affectedCount) } : {}),
  sensitiveOrUnique: checks.sensitiveOrUnique === true,
  externalAccess: checks.externalAccess === true,
  summary: form.summary ?? '',
});
