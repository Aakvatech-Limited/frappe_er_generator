"""Private, named graph configurations for a site user."""

import json
import math

import frappe
from frappe import _
from frappe.model.document import Document

from frappe_er_generator.frappe_er_generator.dependency_explorer import (
    DIRECTIONS,
    MAX_DEPTH,
    MAX_EXPANSIONS,
    MAX_NODES,
    _allowed,
    _flag,
    _name_list,
)

VIEW = "DocType Dependency Explorer View"
LAYOUTS = ("hierarchical", "left-to-right", "radial", "force", "grid")


def _point(point):
    if not isinstance(point, dict):
        frappe.throw(_("Invalid graph position"))
    coordinates = {axis: point.get(axis) for axis in ("x", "y")}
    if any(type(value) not in (float, int) or abs(value) > 1_000_000 or not math.isfinite(value)
           for value in coordinates.values()):
        frappe.throw(_("Invalid graph position"))
    return coordinates


def _configuration(value):
    if isinstance(value, str):
        if len(value) > 100_000:
            frappe.throw(_("Saved view configuration is too large"))
        try:
            value = json.loads(value)
        except ValueError:
            frappe.throw(_("Invalid saved view configuration"))
    if not isinstance(value, dict):
        frappe.throw(_("Invalid saved view configuration"))
    root = value.get("doctype")
    depth = value.get("depth")
    direction = value.get("direction")
    layout = value.get("layout")
    if not isinstance(root, str) or len(root) > 140 or not frappe.db.exists("DocType", root):
        frappe.throw(_("Select a valid root DocType"))
    if type(depth) is not int or not 1 <= depth <= MAX_DEPTH:
        frappe.throw(_("Invalid saved depth"))
    if direction not in DIRECTIONS or layout not in LAYOUTS:
        frappe.throw(_("Invalid direction or layout"))
    app, module = value.get("app", ""), value.get("module", "")
    if any(not isinstance(name, str) or len(name) > 140 for name in (app, module)):
        frappe.throw(_("Invalid app or module filter"))
    positions = value.get("positions", {})
    if not isinstance(positions, dict) or len(positions) > MAX_NODES:
        frappe.throw(_("Too many saved node positions"))
    _name_list(list(positions), MAX_NODES)
    zoom = value.get("zoom", 1)
    if type(zoom) not in (float, int) or not 0.15 <= zoom <= 3:
        frappe.throw(_("Invalid graph zoom"))
    return {
        "doctype": root,
        "depth": depth,
        "direction": direction,
        "layout": layout,
        "app": app,
        "module": module,
        "include_child_tables": _flag(value.get("include_child_tables")),
        "include_inferred": _flag(value.get("include_inferred")),
        "expanded": _name_list(value.get("expanded", []), MAX_EXPANSIONS),
        "positions": {name: _point(point) for name, point in positions.items()},
        "pan": _point(value.get("pan", {"x": 0, "y": 0})),
        "zoom": zoom,
    }


class DocTypeDependencyExplorerView(Document):
    def validate(self):
        self.view_title = (self.view_title or "").strip()
        if not 1 <= len(self.view_title) <= 100:
            frappe.throw(_("Enter a view name of up to 100 characters"))
        self.configuration = json.dumps(_configuration(self.configuration))


def _get_owned_view(name):
    if not isinstance(name, str) or not frappe.db.exists(VIEW, {"name": name, "owner": frappe.session.user}):
        frappe.throw(_("Saved view is unavailable"), frappe.DoesNotExistError)
    return frappe.get_doc(VIEW, name)


@frappe.whitelist()
def list_views(start: int | str = 0, search: str | None = None):
    _allowed()
    try:
        start = max(0, int(start))
    except (TypeError, ValueError):
        frappe.throw(_("Invalid saved view page"))
    filters = {"owner": frappe.session.user}
    if search:
        filters["view_title"] = ["like", f"%{str(search)[:100]}%"]
    return frappe.get_list(VIEW, filters=filters, fields=["name", "view_title"],
                           order_by="modified desc, name asc", offset=start, limit=30)


@frappe.whitelist()
def load_view(name: str):
    _allowed()
    doc = _get_owned_view(name)
    doc.check_permission("read")
    return {"name": doc.name, "title": doc.view_title, "configuration": json.loads(doc.configuration)}


@frappe.whitelist(methods=["POST"])
def save_view(title: str, configuration: dict | str, name: str | None = None):
    _allowed()
    if not isinstance(title, str):
        frappe.throw(_("Enter a view name"))
    doc = _get_owned_view(name) if name else frappe.new_doc(VIEW)
    doc.view_title = title
    doc.configuration = configuration
    doc.save()
    return {"name": doc.name, "title": doc.view_title}


@frappe.whitelist(methods=["POST"])
def delete_view(name: str):
    _allowed()
    _get_owned_view(name).delete()
