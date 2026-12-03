"""Schema and permission regression checks without a database or Redis service."""

import importlib.util
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "frappe_er_generator" / "frappe_er_generator"
BACKEND = "frappe_er_generator.frappe_er_generator.dependency_explorer"


class ValidationError(Exception):
    pass


class PermissionError(Exception):
    pass


class MissingError(Exception):
    pass


def throw(message, exc=ValidationError):
    raise exc(message)


class Meta(SimpleNamespace):
    def get(self, key):
        return getattr(self, key, None)

    def get_field(self, name):
        return next((field for field in self.fields if field.fieldname == name), None)


def field(name, fieldtype, options=None, fetch_from=None):
    return SimpleNamespace(fieldname=name, fieldtype=fieldtype, options=options, fetch_from=fetch_from)


def meta(*fields, child=False, single=False, virtual=False, module="Sales", links=()):
    return Meta(fields=fields, istable=child, issingle=single, is_virtual=virtual,
                is_submittable=False, module=module, links=links)


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ExplorerTest(unittest.TestCase):
    def setUp(self):
        self.docs = {
            "Order": meta(
                field("customer", "Link", "Customer"),
                field("items", "Table", "Order Item"),
                field("party_type", "Select", "\nCustomer\nSupplier\nnot installed"),
                field("party", "Dynamic Link", "party_type"),
                field("free_type", "Link", "DocType"),
                field("free_target", "Dynamic Link", "free_type"),
                field("customer_name", "Data", fetch_from="customer.full_name"),
                field("owner", "Link", "Order"),
            ),
            "Customer": meta(field("address", "Link", "Address"), field("full_name", "Data"),
                             module="CRM"),
            "Address": meta(field("order", "Link", "Order"), module="CRM"),
            "Supplier": meta(module="Buying"),
            "Order Item": meta(field("supplier", "Link", "Supplier"), child=True),
            "Singleton": meta(single=True),
            "Virtual": meta(virtual=True),
            "Support Ticket": meta(
                field("ref_type", "Link", "DocType"),
                field("ref", "Dynamic Link", "ref_type"),
                module="Support",
            ),
        }
        self.docs["Order"].links = [SimpleNamespace(
            hidden=False, link_doctype="Support Ticket", link_fieldname="ref", is_child_table=False,
        )]
        self.frappe = ModuleType("frappe")
        self.frappe.whitelist = lambda **_: lambda fn: fn
        self.frappe._ = lambda message: message
        self.frappe.throw = throw
        self.frappe.parse_json = json.loads
        self.frappe.PermissionError = PermissionError
        self.frappe.DoesNotExistError = MissingError
        self.frappe.scrub = str.lower
        self.frappe.local = SimpleNamespace(module_app={})
        self.frappe.session = SimpleNamespace(user="graph@example.com")
        self.frappe.get_roles = Mock(return_value=["System Manager"])
        self.frappe.get_single = Mock(return_value={})
        self.frappe.get_all = Mock(side_effect=lambda *_args, **_kwargs: sorted(self.docs))
        self.frappe.get_meta = Mock(side_effect=self.docs.__getitem__)
        self.frappe.db = SimpleNamespace(exists=Mock(side_effect=lambda _, name: name in self.docs),
                                         after_commit=SimpleNamespace(add=Mock()))
        self.frappe.cache = Mock()
        self.cache = self.frappe.cache.return_value
        self.cache.get_value.return_value = None
        self.frappe.has_permission = Mock(return_value=True)
        self.frappe.get_list = Mock(return_value=[{"total": 0}])
        self.app_map = {
            name: "crm" if doc.module in ("CRM", "Support") else "erpnext"
            for name, doc in self.docs.items()
        }
        utils = ModuleType("frappe.modules.utils")
        utils.get_doctype_app_map = lambda: self.app_map
        docs = ModuleType("frappe.model.document")
        docs.Document = object
        with patch.dict(sys.modules, {"frappe": self.frappe, "frappe.modules.utils": utils,
                                      "frappe.model.document": docs}):
            self.explorer = load(APP / "dependency_explorer.py", BACKEND)
            with patch.dict(sys.modules, {BACKEND: self.explorer}):
                self.views = load(
                    APP / "doctype" / "doctype_dependency_explorer_view" / "doctype_dependency_explorer_view.py",
                    "test_explorer_views",
                )

    @staticmethod
    def names(graph):
        return [node["id"] for node in graph["nodes"]]

    def test_outgoing_defaults_and_dynamic_targets(self):
        graph = self.explorer.get_dependency_graph("Order")
        self.assertEqual(self.names(graph), ["Order", "Customer", "Supplier"])
        self.assertEqual(graph["direction"], "outgoing")
        self.assertEqual(graph["depth"], 1)
        self.assertEqual(graph["nodes"][0]["dynamic_links"], [
            {"fieldname": "party", "selector": "party_type", "targets": ["Customer", "Supplier"]},
            {"fieldname": "free_target", "selector": "free_type", "targets": []},
        ])
        self.assertTrue(any(edge["source"] == edge["target"] for edge in graph["edges"]))
        self.assertFalse(any(edge["fieldtype"] == "Fetch From" for edge in graph["edges"]))

    def test_incoming_and_combined_filters_keep_root(self):
        graph = self.explorer.get_dependency_graph("Order", direction="incoming", app="crm", module="CRM")
        self.assertEqual(self.names(graph), ["Order", "Address"])
        graph = self.explorer.get_dependency_graph("Order", direction="both", app="crm", module="CRM")
        self.assertEqual(self.names(graph), ["Order", "Address", "Customer"])
        self.assertEqual(self.explorer.get_explorer_filters()["apps"], ["crm", "erpnext"])

    def test_inferred_relationships_and_child_fields(self):
        graph = self.explorer.get_dependency_graph("Order", include_inferred=1, include_child_tables=1)
        self.assertEqual(self.names(graph), ["Order", "Customer", "Order Item", "Supplier", "Support Ticket"])
        self.assertIn(("Fetch From", "Customer"), {(e["fieldtype"], e["target"]) for e in graph["edges"]})
        self.assertIn(("Dashboard Link", "Support Ticket"), {(e["fieldtype"], e["target"]) for e in graph["edges"]})

    def test_incremental_expansion_replays_only_visible_nodes(self):
        graph = self.explorer.get_dependency_graph("Order", expanded=["Support Ticket", "Customer", "Address"])
        self.assertEqual(self.names(graph), ["Order", "Customer", "Supplier", "Address"])
        self.assertEqual(graph["expanded"], ["Customer", "Address"])
        self.assertEqual(graph["nodes"][-1]["level"], 2)
        self.assertEqual(graph["counts"]["doctypes"], 4)

    def test_limits_cover_expansion_and_induced_edges(self):
        self.frappe.get_single.return_value = {"max_nodes": 3}
        with self.assertRaisesRegex(ValidationError, "exceeds 3 DocTypes"):
            self.explorer.get_dependency_graph("Order", expanded=["Customer"])
        self.frappe.get_single.return_value = {"max_edges": 1}
        with self.assertRaisesRegex(ValidationError, "exceeds 1 relationships"):
            self.explorer.get_dependency_graph("Order")
        with self.assertRaisesRegex(ValidationError, "at most 50"):
            self.explorer.get_dependency_graph("Order", expanded=["Customer"] * 51)

    def test_warm_graph_only_reads_adjacent_storage(self):
        schema = self.explorer._build_schema()
        for index in range(10_000):
            name = f"Unrelated {index}"
            schema["nodes"][name] = {"kind": "Master", "app": "erpnext", "module": "Sales"}

        class LookupOnly(dict):
            def __iter__(self):
                raise AssertionError("Warm traversal should not enumerate schema")

            def items(self):
                raise AssertionError("Warm traversal should not enumerate schema")

            def values(self):
                raise AssertionError("Warm traversal should not enumerate schema")

        self.cache.get_value.return_value = {key: LookupOnly(value) for key, value in schema.items()}
        self.frappe.get_meta.reset_mock()
        graph = self.explorer.get_dependency_graph("Order", expanded=["Customer"])
        self.assertIn("Address", self.names(graph))
        self.frappe.get_meta.assert_not_called()

    def test_metadata_invalidation_after_commit(self):
        self.explorer.invalidate_metadata_cache()
        self.cache.delete_value.assert_called_once_with(self.explorer.CACHE_KEY)
        callback = self.frappe.db.after_commit.add.call_args.args[0]
        callback()
        self.assertEqual(self.cache.delete_value.call_count, 2)

    def test_document_count_reads_only_authorized_document_types(self):
        self.frappe.has_permission.side_effect = lambda name, _: name != "Supplier"
        counts = self.explorer.get_document_counts(
            ["Order", "Order", "Order Item", "Singleton", "Virtual", "Supplier", "Missing"],
        )
        self.assertEqual(counts, {
            "Order": 0, "Order Item": None, "Singleton": None, "Virtual": None, "Supplier": None, "Missing": None,
        })
        self.frappe.get_list.assert_called_once_with("Order", fields=[{"COUNT": "name", "as": "total"}], order_by=None)
        with self.assertRaisesRegex(ValidationError, "at most 20"):
            self.explorer.get_document_counts(["Order"] * 21)

    def test_explorer_and_saved_views_enforce_roles_and_owner(self):
        self.frappe.get_roles.return_value = ["Desk User"]
        for method, args in ((self.explorer.get_dependency_graph, ["Order"]),
                             (self.explorer.get_document_counts, [["Order"]]),
                             (self.explorer.get_explorer_filters, []), (self.views.list_views, []),
                             (self.views.load_view, ["private-view"])):
            with self.assertRaises(PermissionError):
                method(*args)
        self.frappe.get_roles.return_value = ["System Manager"]
        self.frappe.db.exists.side_effect = None
        self.frappe.db.exists.return_value = False
        with self.assertRaises(MissingError):
            self.views.load_view("private-view")
        self.frappe.db.exists.assert_called_once_with(
            self.views.VIEW, {"name": "private-view", "owner": self.frappe.session.user},
        )

    def test_saved_view_roundtrip_and_coordinate_validation(self):
        payload = {"doctype": "Order", "depth": 1, "direction": "outgoing", "layout": "grid",
                   "expanded": ["Customer"], "positions": {"Order": {"x": 1.5, "y": -2}}}
        result = self.views._configuration(json.dumps(payload))
        self.assertEqual(result["positions"], payload["positions"])
        self.assertEqual(result["expanded"], ["Customer"])
        payload["positions"]["Order"]["x"] = float("nan")
        with self.assertRaisesRegex(ValidationError, "Invalid graph position"):
            self.views._configuration(payload)


if __name__ == "__main__":
    unittest.main()
