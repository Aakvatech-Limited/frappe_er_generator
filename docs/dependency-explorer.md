# DocType Dependency Explorer

The Explorer maps DocType relationships in Frappe Desk. System Managers can open it from the app, from a DocType Form or List using **Alt+Shift+/**, or at `/app/doctype-dependency-explorer`. The preview has an **Open Full Page** action.

## Explore a graph

- Pick a root DocType. The site defaults to **Outgoing**, **Depth 1**, with child tables off. Directions and depths 1–6 are available.
- Use **App** and **Module** to constrain traversal in the full-page explorer. The root stays visible, and traversal follows only neighbors that satisfy the selected filters. Filters and the selected layout carry through the page URL.
- Select a node to inspect its type, source app and module, or expand one hop using the active direction and filters. Expansion preserves existing node positions. Select **Open DocType** or double-click a node to open its definition.
- Select an edge to see its source, target, field, relationship type, and selector or field path when available. Use **Next** and **Previous** to cycle through DocType name matches.
- Enable **Document counts** for live totals based on the current user's Frappe list permissions. The overlay omits single, child, virtual and unreadable DocTypes. Counts are fetched only when enabled, in batches of up to 20 DocTypes.
- Use **Saved views** to save, update, load or delete private views. They store the current graph filters, expanded nodes, layout, manual node positions, zoom and pan. Frappe rebuilds the graph from current metadata when loading a view.
- Download **SVG** or **PNG** from the full page or preview. Exports cover the rendered graph, including visible counts, when enabled.

## Relationship types

| Type | Source |
| --- | --- |
| Link, Table, Table MultiSelect | Frappe field metadata, including Custom Fields. Table relationships are available with **Child tables** enabled. |
| Dynamic Link | A selector with explicit DocType values yields edges to those installed DocTypes. A selector whose value depends on the document appears in the node inspector so the schema graph does not guess its targets. |
| Fetch From | With **Inferred links** enabled, the Explorer follows a valid `fetch_from` path through its Link field and shows the path in the edge inspector. |
| Dashboard Link | With **Inferred links** enabled, the Explorer follows explicit, visible DocType dashboard link metadata, including configured child-link paths. App-specific dashboard hooks and arbitrary business workflow references require their own metadata. |

The legacy Graphviz API continues to serve its existing callers.

## Configure and deploy

Open **DocType Dependency Explorer Settings** to set the default direction, depth and child-table visibility. The metadata index defaults to a 300-second cache. Set TTL to zero to disable it. DocType, Custom Field, Property Setter and Module Def changes and site migrations invalidate cached schema metadata. The graph defaults to 250 DocTypes and 1,200 relationships. Settings can set up to 500 DocTypes and 2,400 relationships. Both fresh exploration and expansion enforce these limits.

On a Frappe v16 development site:

```sh
yarn install
bench --site <site> migrate
bench build --app frappe_er_generator
bench --site <site> clear-cache
```

Then hard-refresh Desk. On builds with module navigation, verify the Apps entry, Dock, Workspace and Sidebar. In Desk, verify settings save, preview/full-page rendering, named views across sessions, expansion, counts, downloads and accessibility for System Managers. Use a second user with narrower list permissions to verify count differences and saved-view isolation. Verify that a user without System Manager cannot open the Explorer, run its endpoints or access saved views. Edit a Custom Field or Property Setter and confirm the graph reflects the changes after commit.

Run the stand-alone regression suite with `python -m unittest discover -s tests -v`. It covers traversal, filter and expansion limits, Dynamic Links, inferred links, cached traversal against a 10,000-node unrelated schema, count permissions and saved view validation.
