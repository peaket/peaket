"""문서 점검 도구 `roles` 검사의 시험(docs/security/authz-matrix.md §5.5, AZ-T1 ③④⑤, AZ-T14 ⑦).

저장소의 실제 §5.5 표와 openapi를 읽어 작업 하나만 망가뜨리고, 그 작업의 오류가 나오는지 본다.
실행: python -I -m unittest discover -s tools/doc-check -p "test_*.py"
"""
import copy
import os
import sys
import unittest

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_all as dc  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


TEXTS = {dc.ROLE_DOC: read(dc.ROLE_DOC)}
SPEC = yaml.load(read('docs/api/openapi.yaml'), Loader=getattr(yaml, 'CSafeLoader', yaml.SafeLoader))
FAN_ONLY = ('/v1/tickets/{ticketId}/transfers', 'post')
ADMIN = ('/v1/ops/admin-accounts', 'get')


def errors(target, change):
    """작업 하나를 change로 바꾼 openapi의 roles 오류 글."""
    path, method = target
    spec = copy.copy(SPEC)
    spec['paths'] = dict(SPEC['paths'])
    spec['paths'][path] = copy.deepcopy(SPEC['paths'][path])
    change(spec['paths'][path][method])
    rep = dc.Report()
    dc.check_roles(TEXTS, spec, rep)
    return [str(e) for e in rep.errors]


class RolesTest(unittest.TestCase):
    def test_repo_roles_ok(self):
        """AZ-T1 저장소의 openapi 작업은 모두 허용 역할 칸이 있고 security와 맞는다"""
        self.assertEqual([], errors(FAN_ONLY, lambda op: None))

    def test_missing_roles_is_error(self):
        """AZ-T1 ③ openapi 작업 하나에서 허용 역할 칸을 지우면 roles 오류다"""
        got = errors(FAN_ONLY, lambda op: op.pop(dc.ROLE_KEY))
        self.assertEqual(1, len(got), got)
        self.assertIn('POST %s' % FAN_ONLY[0], got[0])
        self.assertIn('%s가 없음' % dc.ROLE_KEY, got[0])

    def test_unknown_role_is_error(self):
        """AZ-T1 ④ 작업 하나에 §5.5 표에 없는 역할 값을 달면 roles 오류다"""
        got = errors(FAN_ONLY, lambda op: op[dc.ROLE_KEY].append('superuser'))
        self.assertTrue(any('표에 없는 값: superuser' in e for e in got), got)

    def test_role_without_credential_is_error(self):
        """AZ-T1 ⑤ 팬 쿠키만 받는 작업에 operator를 달면 roles 오류다"""
        got = errors(FAN_ONLY, lambda op: op[dc.ROLE_KEY].append('operator'))
        self.assertEqual(1, len(got), got)
        self.assertIn("'operator'가 이 작업의 security와 맞지 않음", got[0])

    def test_missing_roles_on_admin_operation_is_error(self):
        """AZ-T14 ⑦ 공개가 아닌 관리 계정 작업에서 허용 역할 칸을 지우면 roles 오류다"""
        got = errors(ADMIN, lambda op: op.pop(dc.ROLE_KEY))
        self.assertEqual(1, len(got), got)
        self.assertIn('GET %s' % ADMIN[0], got[0])


if __name__ == '__main__':
    unittest.main()
