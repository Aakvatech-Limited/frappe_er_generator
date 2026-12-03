"""Bounded schema traversal and permission-aware overlays for the Desk explorer."""

from collections import defaultdict, deque

import frappe
from frappe import _
from frappe.modules.utils import get_doctype_app_map

MAX_DEPTH = 6
MAX_NODES = 500
MAX_EDGES = 2400
DEFAULT_NODES = 250
DEFAULT_EDGES = 1200
COUNT_BATCH = 20
MAX_EXPANSIONS = 50
CHILD_FIELDS = ("Table", "Table MultiSelect")
DIRECTIONS = ("outgoing", "incoming", "both")
CACHE_KEY = "frappe_er_generator:doctype_dependency_metadata:v2"


def can_explore():
    return "System Manager" in frappe.get_roles()


def _allowed():
    if not can_explore():
        frappe.throw(_("System Manager role is required to inspect DocType dependencies"), frappe.PermissionError)


def _settings():
    defaults = {
        "direction": "outgoing", "depth": 1, "include_child_tables": 0, "cache_ttl": 300,
        "max_nodes": DEFAULT_NODES, "max_edges": DEFAULT_EDGES,
    }
    try:
        doc = frappe.get_single("DocType Dependency Explorer Settings")
    except frappe.DoesNotExistError:
        return defaults
    direction = (doc.get("default_direction") or "Outgoing").lower()
    defaults.update(
        direction=direction if direction in DIRECTIONS else defaults["direction"],
        depth=_bounded_setting(doc.get("default_depth"), 1, MAX_DEPTH, 1),
        include_child_tables=int(doc.get("default_include_child_tables") in (1, "1")),
        cache_ttl=_bounded_setting(doc.get("metadata_cache_ttl"), 0, 3600, 300),
        max_nodes=_bounded_setting(doc.get("max_nodes"), 1, MAX_NODES, DEFAULT_NODES),
        max_edges=_bounded_setting(doc.get("max_edges"), 1, MAX_EDGES, DEFAULT_EDGES),
    )
    return defaults


def _bounded_setting(value, minimum, maximum, default):
    try:
        value = int(value)
    except (TypeError, ValueError):
        return default
    return value if minimum <= value <= maximum else default


@frappe.whitelist()
def get_explorer_settings():
    _allowed()
    return {key: value for key, value in _settings().items() if key != "cache_ttl"}


@frappe.whitelist()
def get_explorer_filters():
    _allowed()
    nodes = _cached_schema(_settings()["cache_ttl"])["nodes"]
    return {
        "apps": sorted({node["app"] for node in nodes.values() if node["app"]}),
        "modules": sorted({node["module"] for node in nodes.values() if node["module"]}),
    }


def invalidate_metadata_cache(doc=None, method=None):
    frappe.cache().delete_value(CACHE_KEY)
    frappe.db.after_commit.add(lambda: frappe.cache().delete_value(CACHE_KEY))


def _cached_schema(ttl):
    if ttl:
        stored = frappe.cache().get_value(CACHE_KEY)
        if stored is not None:
            return stored
    schema = _build_schema()
    if ttl:
        frappe.cache().set_value(CACHE_KEY, schema, expires_in_sec=ttl)
    return schema


def _build_schema():
    names = frappe.get_all("DocType", pluck="name", order_by="name asc")
    apps = get_doctype_app_map()
    metadata = {name: frappe.get_meta(name) for name in names}
    nodes, outgoing, incoming = {}, defaultdict(list), defaultdict(list)

    def add_edge(source, target, fieldname, fieldtype, **details):
        if target not in metadata:
            return
        edge = dict(source=source, target=target, fieldname=fieldname, fieldtype=fieldtype, **details)
        outgoing[source].append(edge)
        incoming[target].append(edge)

    for name, meta in metadata.items():
        dynamic_links = []
        nodes[name] = {
            "id": name, "label": name, "module": meta.module,
            "app": apps.get(name) or frappe.local.module_app.get(frappe.scrub(meta.module)),
            "kind": "Child Table" if meta.istable else ("Transaction" if meta.is_submittable else "Master"),
            "dynamic_links": dynamic_links,
        }
        for field in meta.fields:
            if field.fieldtype in ("Link", *CHILD_FIELDS) and field.options:
                add_edge(name, field.options, field.fieldname, field.fieldtype)
            if field.fieldtype == "Dynamic Link":
                selector = meta.get_field((field.options or "").strip())
                targets = []
                if selector and selector.fieldtype == "Select":
                    targets = list(dict.fromkeys(
                        option for value in (selector.options or "").splitlines()
                        if (option := value.strip()) in metadata
                    ))
                dynamic_links.append({
                    "fieldname": field.fieldname, "selector": field.options or "", "targets": targets,
                })
                for target in targets:
                    add_edge(name, target, field.fieldname, "Dynamic Link", via=field.options)
            if field.fetch_from:
                via, sep, target_field = field.fetch_from.partition(".")
                link = meta.get_field(via)
                if sep and link and link.fieldtype == "Link" and link.options in metadata:
                    if metadata[link.options].get_field(target_field):
                        add_edge(name, link.options, field.fieldname, "Fetch From", via=field.fetch_from)

        for link in meta.get("links") or ():
            if link.hidden or link.link_doctype not in metadata:
                continue
            if not metadata[link.link_doctype].get_field(link.link_fieldname):
                continue
            if link.is_child_table:
                parent = metadata.get(link.parent_doctype)
                table = parent and parent.get_field(link.table_fieldname)
                if table and table.fieldtype in CHILD_FIELDS and table.options == link.link_doctype:
                    add_edge(name, link.parent_doctype, link.link_fieldname, "Dashboard Link",
                             via=f"{link.table_fieldname}.{link.link_fieldname}")
            else:
                add_edge(name, link.link_doctype, link.link_fieldname, "Dashboard Link")
    return {"nodes": nodes, "outgoing": dict(outgoing), "incoming": dict(incoming)}


def _flag(value, default=0):
    if value in (None, ""):
        return default
    if value in (0, "0"):
        return 0
    if value in (1, "1"):
        return 1
    frappe.throw(_("Graph flags must be 0 or 1"))


def _name_list(value, maximum):
    if isinstance(value, str):
        try:
            value = frappe.parse_json(value)
        except (TypeError, ValueError):
            frappe.throw(_("Expected a JSON array of DocType names"))
    if not isinstance(value, list) or len(value) > maximum or any(
        not isinstance(name, str) or not name or len(name) > 140 for name in value
    ):
        frappe.throw(_("Provide at most {0} valid DocType names").format(maximum))
    return list(dict.fromkeys(value))


def _collect_graph(schema, root, depth, direction, include_child_tables, include_inferred,
                   app, module, expanded, max_nodes, max_edges):
    nodes = schema["nodes"]

    def visible(name):
        node = nodes[name]
        return name == root or (
            (include_child_tables or node["kind"] != "Child Table")
            and (not app or node["app"] == app)
            and (not module or node["module"] == module)
        )

    def usable(edge):
        return (
            (include_child_tables or (
                edge["fieldtype"] not in CHILD_FIELDS
                and nodes[edge["source"]]["kind"] != "Child Table"
                and nodes[edge["target"]]["kind"] != "Child Table"
            ))
            and (include_inferred or edge["fieldtype"] not in ("Fetch From", "Dashboard Link"))
        )

    distances = {root: 0}

    def neighbors(current):
        if direction != "incoming":
            for edge in schema["outgoing"].get(current, ()):
                yield edge["target"], edge
        if direction != "outgoing":
            for edge in schema["incoming"].get(current, ()):
                yield edge["source"], edge

    def visit(current):
        level = distances[current] + 1
        discovered = []
        for neighbor, edge in neighbors(current):
            if neighbor in distances or not visible(neighbor) or not usable(edge):
                continue
            if len(distances) >= max_nodes:
                frappe.throw(_("Graph exceeds {0} DocTypes. Narrow the filters or reduce the depth.").format(max_nodes))
            distances[neighbor] = level
            discovered.append(neighbor)
        return discovered

    queue = deque([root])
    while queue:
        current = queue.popleft()
        if distances[current] < depth:
            queue.extend(visit(current))
    applied = []
    for current in expanded:
        if current in distances:
            visit(current)
            applied.append(current)

    edges, seen = [], set()
    for source in sorted(distances):
        for edge in schema["outgoing"].get(source, ()):
            if edge["target"] not in distances or not usable(edge):
                continue
            key = tuple(edge.items())
            if key in seen:
                continue
            if len(edges) >= max_edges:
                frappe.throw(_("Graph exceeds {0} relationships. Narrow the filters or reduce the depth.").format(max_edges))
            seen.add(key)
            edges.append(edge)
    return [
        dict(nodes[name], level=level)
        for name, level in sorted(distances.items(), key=lambda item: (item[1], item[0]))
    ], edges, applied


@frappe.whitelist()
def get_dependency_graph(
    doctype: str,
    depth: int | str | None = None,
    direction: str | None = None,
    include_child_tables: int | str | None = None,
    app: str | None = None,
    module: str | None = None,
    include_inferred: int | str | None = None,
    expanded: list[str] | str | None = None,
):
    """Return schema relationships and replay one-hop expansions from visible nodes."""
    _allowed()
    settings = _settings()
    depth = settings["depth"] if depth in (None, "") else depth
    direction = direction or settings["direction"]
    try:
        depth = int(depth)
    except (TypeError, ValueError):
        frappe.throw(_("Depth must be an integer"))
    if not 1 <= depth <= MAX_DEPTH:
        frappe.throw(_("Depth must be between 1 and {0}").format(MAX_DEPTH))
    if any(value is not None and (not isinstance(value, str) or len(value) > 140) for value in (app, module)):
        frappe.throw(_("Invalid app or module filter"))
    if direction not in DIRECTIONS:
        frappe.throw(_("Invalid direction"))
    if not isinstance(doctype, str) or not frappe.db.exists("DocType", doctype):
        frappe.throw(_("Select a valid DocType"))

    include_child_tables = _flag(include_child_tables, settings["include_child_tables"])
    include_inferred = _flag(include_inferred)
    expanded = _name_list(expanded, MAX_EXPANSIONS) if expanded is not None else []
    schema = _cached_schema(settings["cache_ttl"])
    if doctype not in schema["nodes"]:
        frappe.throw(_("DocType not found"))

    nodes, edges, applied = _collect_graph(
        schema, doctype, depth, direction, include_child_tables, include_inferred,
        app, module, expanded, settings["max_nodes"], settings["max_edges"],
    )
    return {
        "root": doctype, "depth": depth, "direction": direction,
        "nodes": nodes, "edges": edges, "expanded": applied,
        "counts": {
            "doctypes": len(nodes), "relationships": len(edges),
            "masters": sum(node["kind"] == "Master" for node in nodes),
            "transactions": sum(node["kind"] == "Transaction" for node in nodes),
            "child_tables": sum(node["kind"] == "Child Table" for node in nodes),
        },
        "limitations": [
            "Dynamic Link selectors without a fixed list of targets are shown in the DocType inspector."
        ],
    }


@frappe.whitelist()
def get_document_counts(doctypes: list[str] | str):
    """Count documents visible through Frappe's permission-aware list query."""
    _allowed()
    counts = {}
    for name in _name_list(doctypes, COUNT_BATCH):
        counts[name] = None
        if not frappe.db.exists("DocType", name):
            continue
        meta = frappe.get_meta(name)
        if meta.istable or meta.issingle or meta.is_virtual or not frappe.has_permission(name, "read"):
            continue
        try:
            rows = frappe.get_list(name, fields=[{"COUNT": "name", "as": "total"}], order_by=None)
        except frappe.PermissionError:
            continue
        if rows:
            counts[name] = int(rows[0]["total"])
    return counts
