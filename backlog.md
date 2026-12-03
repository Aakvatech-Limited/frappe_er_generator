# Frappe ER Generator backlog

This file tracks the DocType Dependency Explorer roadmap from implementation through release verification. Use the requirement IDs in future commits and PRs. Update the status and evidence when work merges or is verified.

**Development stage** — All roadmap requirements below are implemented. REQ-001 through REQ-004 are merged into `main`. REQ-005 through REQ-013 are implemented on `feat/complete-dependency-explorer-roadmap` and await merge. Live Frappe v16 acceptance remains open.

| ID | Requirement | Implementation status | Evidence |
| --- | --- | --- | --- |
| REQ-001 | Inspect graph relationships by selecting an edge. Show the source, target, field name, and field type. | Implemented on `main` | [PR #10](https://github.com/Aakvatech-Limited/frappe_er_generator/pull/10) |
| REQ-002 | Save site-wide explorer defaults. Use Outgoing, depth 1, and child tables off as the initial defaults. | Implemented on `main` | [PR #10](https://github.com/Aakvatech-Limited/frappe_er_generator/pull/10) and [PR #11](https://github.com/Aakvatech-Limited/frappe_er_generator/pull/11) |
| REQ-003 | Cache schema metadata, invalidate it after changes, and reuse indexed relationships during traversal. | Implemented on `main`. Indexed traversal is implemented on the roadmap branch. | [PR #11](https://github.com/Aakvatech-Limited/frappe_er_generator/pull/11) and warm-cache regression test |
| REQ-004 | Highlight matching DocTypes and cycle through results with Find Next and Previous. | Implemented on `main`. First-use Previous wraparound and active-match highlighting are improved on the roadmap branch. | [PR #11](https://github.com/Aakvatech-Limited/frappe_er_generator/pull/11) and Chromium smoke test |
| REQ-005 | Export the rendered graph as SVG and PNG from the preview and full-page explorer. | Implemented on the roadmap branch | Chromium verified both download formats from the full-page explorer |
| REQ-006 | Expand a visible node by one hop while preserving existing node positions. | Implemented on the roadmap branch | Traversal regression test and Chromium position check |
| REQ-007 | Filter traversal by app and module while keeping the root visible. | Implemented on the roadmap branch | Filter regression test and Chromium control check |
| REQ-008 | Detect Dynamic Links. Draw edges for fixed target choices and show record-selected target fields in the node inspector. | Implemented on the roadmap branch | Dynamic Link regression test and Chromium inspector check |
| REQ-009 | Make graph node and relationship limits configurable within enforced ceilings. | Implemented on the roadmap branch | Node-limit and edge-limit regression tests |
| REQ-010 | Save, update, load, and delete private named views with graph filters, expansion history, node positions, zoom, and pan. | Implemented on the roadmap branch | Owner and configuration tests. Chromium exercised save, restore, and deletion. |
| REQ-011 | Display optional live document counts using the current user's Frappe list permissions. | Implemented on the roadmap branch | Count permission regression test and Chromium overlay check with mocked responses |
| REQ-012 | Show optional inferred relationships from valid Fetch From paths and configured DocType Dashboard Links. | Implemented on the roadmap branch | Inferred relationship regression test |
| REQ-013 | Add automated regression coverage and verify that warm traversal avoids scanning a large unrelated schema. | Implemented on the roadmap branch | 10 passing tests, including a 10,000-node unrelated-schema fixture. The repository workflow runs the suite. |

## Stage closure

- [x] Implement REQ-001 through REQ-013 and record the evidence.
- [x] Pass the local regression suite, JavaScript checks, and Chromium smoke test with mocked Frappe responses.
- [ ] Merge the roadmap branch into `main` and update the statuses above.
- [ ] Run Frappe v16 migration and asset build, then verify navigation, saved-view isolation, counts under different permissions, and global settings on a running site.

Deployment steps and the acceptance checklist are in [the Dependency Explorer guide](docs/dependency-explorer.md).
