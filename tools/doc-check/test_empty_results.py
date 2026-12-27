"""문서 점검 도구 `api` 검사의 빈 결과 규칙 시험(docs/api/guidelines.md §12, ADR-0617).

실행: python -I -X utf8 -m unittest discover -s tools/doc-check -p "test_*.py"
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_all as dc  # noqa: E402
from test_contract_rules import run  # noqa: E402

PROBLEMS = """\
x-peaket-problem-types:
  types:
    not-found: { status: 404, title: "찾을 수 없습니다" }
    seatmap-not-created: { status: 404, title: "아직 만든 좌석맵이 없습니다" }
"""
LIST = """\
/v1/orders:
  get:
    operationId: listOrders
    responses: { '200': { description: 목록, content: { application/json: { schema: { $ref: '#/components/schemas/OrderPage' } } } } }
"""
ONE = """\
/v1/productions/{productionId}/seatmap%s:
  get:
    operationId: getProductionSeatmap
    responses: { '404': { description: "%s" } }
"""


def errors(paths, schemas=''):
    rep = run(dc.check_empty_results, paths, problems=PROBLEMS, schemas=schemas + '\n' if schemas else '')
    # 명세를 읽지 못해 아무것도 보지 않은 통과를 막는다
    assert rep.info['api']['list_responses'] == (1 if schemas else 0)
    return [str(e) for e in rep.errors]


class EmptyResults(unittest.TestCase):
    def test_list_items_required(self):
        self.assertEqual(errors(LIST, 'OrderPage: { type: object, required: [items], properties: { items: { type: array, items: { type: string } } } }'), [])

    def test_list_items_not_required(self):
        found = errors(LIST, 'OrderPage: { type: object, properties: { items: { type: array, items: { type: string } } } }')
        self.assertEqual(len(found), 1)
        self.assertIn('items', found[0])

    def test_list_items_nullable(self):
        self.assertEqual(len(errors(LIST, 'OrderPage: { type: object, required: [items], properties: { items: { type: [array, "null"], items: { type: string } } } }')), 1)

    def test_list_in_all_of(self):
        self.assertEqual(len(errors(LIST, 'OrderPage: { allOf: [{ type: object, properties: { items: { type: array, items: { type: string } } } }] }')), 1)

    def test_not_yet_without_name(self):
        self.assertEqual(len(errors(ONE % ('', 'not-found: 아직 좌석맵이 없음'))), 1)

    def test_not_yet_with_name(self):
        self.assertEqual(errors(ONE % ('', 'seatmap-not-created: 아직 없음. not-found: 없는 공연')), [])

    def test_missing_target_only(self):
        self.assertEqual(errors(ONE % ('', '없는 공연')), [])

    def test_static_file_is_exempt(self):
        self.assertEqual(errors(ONE % ('/{hashPrefix}.json', '아직 게시 전')), [])


if __name__ == '__main__':
    unittest.main()
