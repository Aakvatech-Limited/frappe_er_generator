import cytoscape from "cytoscape";

const METHOD = "frappe_er_generator.frappe_er_generator.dependency_explorer.get_dependency_graph";
const COLORS = { Master: "#d8f3e3", Transaction: "#dceaff", "Child Table": "#f5e6ca" };
let activeDialog = null;

function currentDocType() {
  const route = frappe.get_route();
  if (!route || !["Form", "List"].includes(route[0])) return null;
  return route[1] || null;
}

function graphElements(result) {
  return [
    ...result.nodes.map((n) => ({
      data: { ...n, displayLabel: n.label, color: COLORS[n.kind] || "#eee" },
      classes: n.id === result.root ? "graph-root" : "",
    })),
    ...result.edges.map((e) => ({
      data: { id: "relationship:" + JSON.stringify([e.source, e.target, e.fieldname, e.fieldtype, e.via]), ...e },
    })),
  ];
}

// Built-in Cytoscape layouts only: no extra extension or build dependency.
const LAYOUTS = ["hierarchical", "left-to-right", "radial", "force", "grid"];

function normalizedLayout(name) {
  return LAYOUTS.includes(name) ? name : "hierarchical";
}

function graphLayout(cy, root, name) {
  const layout = normalizedLayout(name);
  const rootNode = cy.getElementById(root);
  const common = { padding: 45, fit: true, animate: false };
  if (layout === "hierarchical" || layout === "left-to-right") {
    return {
      ...common, name: "breadthfirst", directed: true,
      roots: rootNode, circle: false,
      spacingFactor: 1.4, avoidOverlap: true,
      nodeDimensionsIncludeLabels: true,
      maximal: false,
      ...(layout === "left-to-right" ? { transform: (_node, position) => ({ x: position.y, y: position.x }) } : {}),
    };
  }
  if (layout === "radial") {
    return {
      ...common, name: "concentric",
      concentric: (node) => Math.max(0, 7 - (Number(node.data("level")) || 0)),
      levelWidth: () => 1, minNodeSpacing: 45,
      startAngle: -Math.PI / 2, clockwise: true,
      equidistant: true, avoidOverlap: true,
    };
  }
  if (layout === "force") {
    return {
      ...common, name: "cose", randomize: false,
      nodeRepulsion: () => 650000, nodeOverlap: 22,
      idealEdgeLength: () => 145, edgeElasticity: () => 90,
      numIter: 600, gravity: 0.7,
    };
  }
  return { ...common, name: "grid", avoidOverlap: true, condense: false, rows: undefined, cols: undefined };
}

function applyGraphLayout(cy, root, name) {
  if (!cy || cy.destroyed()) return;
  cy.layout(graphLayout(cy, root, name)).run();
}

// Shared by the quick preview and the full-page Desk explorer.
function renderGraph(container, result, onNodeClick, layoutName = "hierarchical", onEdgeClick = null) {
  const cy = cytoscape({
    container,
    elements: graphElements(result),
    style: [
      { selector: "node", style: { "background-color": "data(color)", label: "data(displayLabel)", color: "#233247", "font-size": 11, "text-valign": "center", "text-halign": "center", "text-wrap": "wrap", "text-max-width": 120, width: "label", height: 36, padding: "15px", "border-color": "#8b9eb1", "border-width": 1, shape: "round-rectangle" } },
      { selector: "node.graph-root", style: { "border-width": 3, "border-color": "#316bb2" } },
      { selector: "edge", style: { width: 1.5, "line-color": "#99a6b6", "target-arrow-color": "#99a6b6", "target-arrow-shape": "triangle", "curve-style": "bezier", "arrow-scale": 0.8 } },
      { selector: "node:selected", style: { "border-width": 3, "border-color": "#2274c7" } },
      { selector: "node.search-match", style: { "border-width": 3, "border-color": "#df9b1c" } },
      { selector: "node.search-current", style: { "border-width": 4, "border-color": "#b65b0c" } },
      { selector: 'edge[fieldtype = "Dynamic Link"], edge[fieldtype = "Fetch From"], edge[fieldtype = "Dashboard Link"]', style: { "line-style": "dashed" } },
      { selector: "edge:selected", style: { width: 4, "line-color": "#2274c7", "target-arrow-color": "#2274c7" } },
    ],
    layout: { name: "preset" },
    minZoom: 0.15, maxZoom: 3,
  });
  applyGraphLayout(cy, result.root, layoutName);
  cy.on("tap", "node", (event) => onNodeClick(event.target.data("id")));
  if (onEdgeClick) cy.on("tap", "edge", (event) => onEdgeClick(event.target.data()));
  return cy;
}

function updateGraph(cy, result, anchor) {
  const elements = graphElements(result);
  const ids = new Set(elements.map((element) => element.data.id));
  const center = cy.getElementById(anchor).position();
  const addedNodes = elements.filter((element) =>
    !element.data.source && cy.getElementById(element.data.id).empty()
  );
  const radius = Math.max(165, addedNodes.length * 23);
  addedNodes.forEach((element, index) => {
    const angle = 2 * Math.PI * index / addedNodes.length;
    element.position = { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
  cy.batch(() => {
    cy.elements().filter((element) => !ids.has(element.id())).remove();
    elements.forEach((element) => {
      const existing = cy.getElementById(element.data.id);
      if (existing.empty()) {
        cy.add(element);
      } else if (existing.isNode()) {
        const { id, displayLabel, ...data } = element.data;
        existing.data(data);
      }
    });
  });
}

function graphSvg(cy, box) {
  const namespace = "http://www.w3.org/2000/svg";
  function element(parent, tag, attributes) {
    const item = document.createElementNS(namespace, tag);
    Object.entries(attributes).forEach(([key, value]) => item.setAttribute(key, value));
    parent?.appendChild(item);
    return item;
  }
  const svg = element(null, "svg", {
    viewBox: [box.x1 - 10, box.y1 - 10, box.w + 20, box.h + 20].join(" "),
    width: Math.ceil(box.w + 20),
    height: Math.ceil(box.h + 20),
  });
  element(svg, "rect", { x: box.x1 - 10, y: box.y1 - 10, width: "100%", height: "100%", fill: "#fff" });
  const defs = element(svg, "defs", {});
  const markers = new Map();
  const xy = ({ x, y }) => x + " " + y;
  cy.edges().forEach((edge) => {
    const start = edge.sourceEndpoint();
    const end = edge.targetEndpoint();
    if (![start?.x, start?.y, end?.x, end?.y].every(Number.isFinite)) return;
    const controls = edge.controlPoints() || [];
    const stroke = edge.style("line-color");
    const path = ["M", xy(start)];
    controls.forEach((control, index) => {
      const next = controls[index + 1];
      const point = next ? { x: (control.x + next.x) / 2, y: (control.y + next.y) / 2 } : end;
      path.push("Q", xy(control), xy(point));
    });
    if (!controls.length) path.push("L", xy(end));
    if (!markers.has(stroke)) {
      const id = "arrow-" + markers.size;
      markers.set(stroke, id);
      const marker = element(defs, "marker", {
        id, viewBox: "0 0 8 8", refX: 8, refY: 4, markerWidth: 8, markerHeight: 8,
        markerUnits: "userSpaceOnUse", orient: "auto",
      });
      element(marker, "path", { d: "M0 0L8 4L0 8Z", fill: stroke });
    }
    const attributes = {
      d: path.join(" "), fill: "none", stroke, "stroke-width": parseFloat(edge.style("width")),
      "marker-end": "url(#" + markers.get(stroke) + ")",
    };
    if (edge.style("line-style") === "dashed") attributes["stroke-dasharray"] = "5 4";
    element(svg, "path", attributes);
  });
  const measure = document.createElement("canvas").getContext("2d");
  cy.nodes().forEach((node) => {
    const { x, y } = node.position();
    const border = parseFloat(node.style("border-width"));
    const width = node.outerWidth() - border;
    const height = node.outerHeight() - border;
    element(svg, "rect", {
      x: x - width / 2, y: y - height / 2, width, height, rx: 8,
      fill: node.style("background-color"), stroke: node.style("border-color"), "stroke-width": border,
    });
    const size = parseFloat(node.style("font-size"));
    const family = node.style("font-family");
    const max = parseFloat(node.style("text-max-width"));
    measure.font = size + "px " + family;
    const lines = node.data("displayLabel").split("\n").flatMap((paragraph) => {
      const wrapped = [""];
      for (const word of paragraph.split(/\s+/)) {
        const line = wrapped.at(-1);
        if (line && measure.measureText(line + " " + word).width > max) wrapped.push(word);
        else wrapped[wrapped.length - 1] = line ? line + " " + word : word;
      }
      return wrapped;
    });
    const text = element(svg, "text", {
      x, fill: node.style("color"), "text-anchor": "middle", "dominant-baseline": "central",
      "font-size": size, "font-family": family,
    });
    lines.forEach((line, index) => {
      element(text, "tspan", { x, y: y + (index - (lines.length - 1) / 2) * size * 1.2 }).textContent = line;
    });
  });
  return new XMLSerializer().serializeToString(svg);
}

async function exportGraph(cy, root, format) {
  if (!cy || cy.destroyed()) return;
  const box = cy.elements().boundingBox();
  const dimension = Math.max(box.w, box.h, 1);
  const data = format === "svg"
    ? new Blob([graphSvg(cy, box)], { type: "image/svg+xml" })
    : await cy.png({ full: true, bg: "#ffffff", maxWidth: Math.min(4096, dimension * 2), maxHeight: Math.min(4096, dimension * 2), output: "blob-promise" });
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = (root.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "dependency-graph") + "." + format;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportButtons(getGraph, getRoot) {
  return ["svg", "png"].map((format) =>
    $('<button type="button" class="btn btn-default btn-sm"></button>')
      .text(format.toUpperCase())
      .attr("aria-label", __("Export graph as {0}", [format.toUpperCase()]))
      .on("click", async () => {
        try {
          await exportGraph(getGraph(), getRoot(), format);
        } catch (error) {
          console.error("Dependency explorer export:", error);
          frappe.msgprint(__("Unable to export this graph."));
        }
      })
  );
}

// Only metadata from the existing graph API is displayed; no document records are queried.
function relationshipInspector(container, edge) {
  const panel = $(container);
  panel.empty();
  if (!edge) {
    panel.append($("<span></span>").text(__("Select a connecting line to inspect its relationship.")));
    return;
  }
  const title = $("<strong></strong>").text(__("Relationship details"));
  const fields = [
    [__("Source DocType"), edge.source],
    [__("Target DocType"), edge.target],
    [__("Linking field"), edge.fieldname || __("Not available")],
    [__("Field type"), edge.fieldtype || __("Not available")],
  ];
  if (edge.via) fields.push([__("Via"), edge.via]);
  const table = $('<div style="display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin-top:8px"></div>');
  fields.forEach(([label, value]) => {
    table.append($("<span class='text-muted'></span>").text(label));
    table.append($("<span></span>").text(value));
  });
  panel.append(title, table);
}

function graphSummary(result) {
  const c = result.counts;
  return c.doctypes + " DocTypes · " + c.relationships + " relationships · " +
    c.masters + " masters · " + c.transactions + " transactions · " + c.child_tables + " child tables";
}

function openExplorer() {
  if (activeDialog) return;
  const doctype = currentDocType();
  if (!doctype) {
    frappe.show_alert({ message: __("Open a DocType Form or List first"), indicator: "orange" });
    return;
  }
  const dialog = new frappe.ui.Dialog({
    title: __("DocType Dependency Explorer"),
    size: "extra-large",
    fields: [
      { fieldname: "doctype", fieldtype: "Link", options: "DocType", label: __("Root DocType"), reqd: 1, default: doctype },
      { fieldname: "depth", fieldtype: "Int", label: __("Depth"), default: 1, reqd: 1 },
      { fieldname: "direction", fieldtype: "Select", label: __("Direction"), options: "outgoing\nincoming\nboth", default: "outgoing" },
      { fieldname: "include_child_tables", fieldtype: "Check", label: __("Include Child Tables"), default: 0 },
      { fieldname: "column", fieldtype: "Column Break" },
      { fieldname: "legend", fieldtype: "HTML", options: '<div style="font-size:12px">🟩 Master (non-submittable) &nbsp; 🟦 Transaction (submittable) &nbsp; 🟨 Child Table</div>' },
      { fieldname: "layout", fieldtype: "Select", label: __("Graph Layout"), options: "hierarchical\nleft-to-right\nradial\nforce\ngrid", default: "hierarchical" },
      { fieldname: "graph", fieldtype: "HTML" },
    ],
    primary_action_label: __("Explore"),
    primary_action: async (values) => {
      const container = dialog.fields_dict.graph.$wrapper;
      try {
        const response = await frappe.call({ method: METHOD, args: values, freeze: true });
        const result = response.message;
        if (!result) return;
        const summary = $('<div class="small text-muted" style="margin:8px 0"></div>').text(graphSummary(result));
        const controls = $('<div style="margin:8px 0;display:flex;gap:8px"></div>');
        const fitButton = $('<button type="button" class="btn btn-xs btn-default"></button>').text(__("Fit to screen"));
        const zoomInButton = $('<button type="button" class="btn btn-xs btn-default">+</button>');
        const zoomOutButton = $('<button type="button" class="btn btn-xs btn-default">−</button>');
        const newTabButton = $('<button type="button" class="btn btn-sm btn-primary"></button>')
          .text(__("Open Full Page ↗"))
          .attr("title", __("Open dependency graph in a new browser tab"))
          .on("click", openFullPage);
        controls.append(newTabButton, fitButton, zoomInButton, zoomOutButton,
          ...exportButtons(() => dialog._dependencyCy, () => result.root));
        const graphBox = $('<div style="width:100%;height:55vh;min-height:340px;border:1px solid var(--border-color);border-radius:8px"></div>');
        const details = $('<div class="small" role="status" aria-live="polite" style="padding:10px;margin-top:8px;border:1px solid var(--border-color);border-radius:6px"></div>');
        relationshipInspector(details, null);
        if (dialog._dependencyCy) dialog._dependencyCy.destroy();
        container.empty().append(summary, controls, graphBox, details);
        dialog._dependencyCy = renderGraph(graphBox[0], result, (name) => {
          dialog.hide();
          frappe.set_route("Form", "DocType", name);
        }, values.layout, (edge) => relationshipInspector(details, edge));
        fitButton.on("click", () => dialog._dependencyCy.fit(undefined, 35));
        zoomInButton.on("click", () => dialog._dependencyCy.zoom({ level: Math.min(3, dialog._dependencyCy.zoom() * 1.2), renderedPosition: { x: graphBox.width() / 2, y: graphBox.height() / 2 } }));
        zoomOutButton.on("click", () => dialog._dependencyCy.zoom({ level: Math.max(0.15, dialog._dependencyCy.zoom() / 1.2), renderedPosition: { x: graphBox.width() / 2, y: graphBox.height() / 2 } }));
      } catch (error) {
        console.error("Dependency explorer:", error);
        frappe.msgprint(__("Unable to load DocType dependencies. Check permissions and server logs."));
      }
    },
  });
  const openFullPage = () => {
    const values = dialog.get_values();
    if (!values) return;
    if (+values.depth < 1 || +values.depth > 6) {
      frappe.msgprint(__("Depth must be between 1 and 6"));
      return;
    }
    const params = new URLSearchParams({
      doctype: values.doctype,
      depth: String(values.depth),
      direction: values.direction || "outgoing",
      include_child_tables: values.include_child_tables ? "1" : "0",
      layout: normalizedLayout(values.layout),
    });
    window.open("/app/doctype-dependency-explorer?" + params.toString(), "_blank", "noopener");
  };
  dialog.set_secondary_action(openFullPage, __("Open in New Tab"));

  activeDialog = dialog;
  dialog.onhide = () => {
    if (dialog._dependencyCy) dialog._dependencyCy.destroy();
    activeDialog = null;
  };
  dialog.show();
  // Load site-wide defaults without delaying the dialog or overwriting user edits.
  frappe.call({
    method: "frappe_er_generator.frappe_er_generator.dependency_explorer.get_explorer_settings",
  }).then(({ message: settings }) => {
    if (!settings || activeDialog !== dialog) return;
    if (Number(dialog.get_value("depth")) === 1) dialog.set_value("depth", settings.depth);
    if (dialog.get_value("direction") === "outgoing") dialog.set_value("direction", settings.direction);
    if (!dialog.get_value("include_child_tables")) dialog.set_value("include_child_tables", settings.include_child_tables);
  }).catch((error) => console.warn("Explorer defaults unavailable:", error));
  // Header action remains visible before and after graph generation.
  const headerButton = $('<button type="button" class="btn btn-sm btn-primary" style="margin-left:12px"></button>')
    .text(__("Open Full Page ↗"))
    .attr("title", __("Open diagram in a new browser tab"))
    .on("click", openFullPage);
  dialog.$wrapper.find(".modal-header .modal-title").first().after(headerButton);
  const settingsButton = $('<button type="button" class="btn btn-sm btn-default" style="margin-left:6px"></button>')
    .text(__("Settings"))
    .on("click", () => frappe.set_route("Form", "DocType Dependency Explorer Settings"));
  headerButton.after(settingsButton);
}

window.frappeERDependencyOpen = openExplorer;
window.frappeERDependencyRenderGraph = renderGraph;
window.frappeERDependencyGraphSummary = graphSummary;
window.frappeERDependencyRelationshipInspector = relationshipInspector;

window.frappeERDependencyApplyLayout = applyGraphLayout;
window.frappeERDependencyNormalizeLayout = normalizedLayout;

window.frappeERDependencyUpdateGraph = updateGraph;
window.frappeERDependencyExportButtons = exportButtons;
