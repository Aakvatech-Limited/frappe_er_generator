import frappe
from frappe.model.document import Document

from frappe_er_generator.frappe_er_generator.dependency_explorer import (
    MAX_DEPTH,
    MAX_EDGES,
    MAX_NODES,
    invalidate_metadata_cache,
)


class DocTypeDependencyExplorerSettings(Document):
    def validate(self):
        if self.default_direction not in ("Outgoing", "Incoming", "Both"):
            frappe.throw("Default direction must be Outgoing, Incoming, or Both")
        try:
            depth = int(self.default_depth or 0)
            ttl = int(self.metadata_cache_ttl or 0)
        except (TypeError, ValueError):
            frappe.throw("Depth and cache TTL must be whole numbers")
        if not 1 <= depth <= MAX_DEPTH:
            frappe.throw("Default depth must be between 1 and 6")
        if not 0 <= ttl <= 3600:
            frappe.throw("Metadata cache TTL must be between 0 and 3600 seconds")

        for fieldname, maximum in (("max_nodes", MAX_NODES), ("max_edges", MAX_EDGES)):
            try:
                valid = 1 <= int(self.get(fieldname) or 0) <= maximum
            except (TypeError, ValueError):
                valid = False
            if not valid:
                frappe.throw(f"{self.meta.get_label(fieldname)} must be between 1 and {maximum}")

    def on_update(self):
        invalidate_metadata_cache()
