frappe.pages["doctype-dependency-explorer"].on_page_load = function (wrapper) {
  const api = "frappe_er_generator.frappe_er_generator.dependency_explorer.";
  const viewsApi = "frappe_er_generator.frappe_er_generator.doctype.doctype_dependency_explorer_view.doctype_dependency_explorer_view.";
  const page = frappe.ui.make_app_page({
    parent: wrapper,
    title: __("DocType Dependency Explorer"),
    single_column: true,
  });
  const container = $(page.body).empty();
  const controls = $('<div style="display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0"></div>').appendTo(container);
  const actions = $('<div style="display:flex;flex-wrap:wrap;align-items:end;gap:8px;margin:8px 0"></div>').appendTo(container);
  const summary = $('<div class="small text-muted" role="status" style="margin:8px 0"></div>').appendTo(container);
  const graphBox = $('<div style="height:calc(100vh - 310px);min-height:400px;width:100%;border:1px solid var(--border-color);border-radius:8px"></div>').appendTo(container)[0];
  const details = $('<div class="small" aria-live="polite" style="margin:10px 0;padding:12px;border:1px solid var(--border-color);border-radius:8px"></div>').appendTo(container);
  const state = { cy: null, result: null, values: null, loading: false, view: null, counts: new Map(), countRun: 0 };
  wrapper._dependencyExplorer = state;

  function input(parent, label, field) {
    $('<label style="display:flex;flex-direction:column;gap:4px;font-weight:normal;margin:0"></label>')
      .append($("<span>").text(label), field).appendTo(parent);
    return field;
  }

  function select(parent, label, options) {
    const field = $('<select class="form-control input-sm"></select>').attr("aria-label", label);
    options.forEach(([value, text]) => field.append($("<option>").val(value).text(text)));
    return input(parent, label, field);
  }

  function button(parent, label, click, primary = false) {
    return $('<button type="button" class="btn btn-sm"></button>')
      .addClass(primary ? "btn-primary" : "btn-default").text(label).on("click", click).appendTo(parent);
  }

  const root = input(controls, __("Root DocType"), $('<input class="form-control input-sm" type="text">'));
  const depth = input(controls, __("Depth"), $('<input class="form-control input-sm" style="width:72px" type="number" min="1" max="6">'));
  const direction = select(controls, __("Direction"), [
    ["outgoing", __("Outgoing")], ["incoming", __("Incoming")], ["both", __("Both")],
  ]);
  const app = select(controls, __("App"), [["", __("All apps")]]);
  const module = select(controls, __("Module"), [["", __("All modules")]]);
  const child = input(controls, __("Child tables"), $('<input type="checkbox" style="margin:9px 0">'));
  const inferred = input(controls, __("Inferred links"), $('<input type="checkbox" style="margin:9px 0">'));
  const layout = select(controls, __("Graph layout"), [
    ["hierarchical", __("Hierarchical")], ["left-to-right", __("Left to right")],
    ["radial", __("Radial")], ["force", __("Force directed")], ["grid", __("Grid")],
  ]);
  const exploreButton = button(controls, __("Explore"), () => explore(), true);
  const find = input(actions, __("Find node"), $('<input class="form-control input-sm" style="width:155px" type="search">'));
  button(actions, __("Previous"), () => navigateMatches(-1));
  button(actions, __("Next"), () => navigateMatches(1));
  const findCount = $('<span class="small text-muted" aria-live="polite"></span>').appendTo(actions);
  button(actions, __("Fit"), () => state.cy?.fit(undefined, 35));
  button(actions, __("Zoom in"), () => zoom(1.2));
  button(actions, __("Zoom out"), () => zoom(1 / 1.2));
  const counts = input(actions, __("Document counts"), $('<input type="checkbox" style="margin:9px 0">')
    .attr("title", __("Counts documents visible to you in Frappe list views")));
  const exportActions = $("<span>").appendTo(actions);
  button(actions, __("Saved views"), openViews);
  button(actions, __("Settings"), () => frappe.set_route("Form", "DocType Dependency Explorer Settings"));
  details.text(__("Select a DocType to expand it, or select a connection to inspect its relationship."));

  function setOption(field, value) {
    if (value && !field.find("option").toArray().some((option) => option.value === value)) {
      field.append($("<option>").val(value).text(value));
    }
    field.val(value || "");
  }

  let filtersRequest;
  function loadFilters() {
    if (!filtersRequest) {
      filtersRequest = frappe.call({ method: api + "get_explorer_filters" }).then(({ message }) => {
        for (const [field, choices] of [[app, message.apps], [module, message.modules]]) {
          const current = field.val();
          field.find("option").slice(1).remove();
          choices.forEach((choice) => field.append($("<option>").val(choice).text(choice)));
          setOption(field, current);
        }
      }).catch((error) => {
        filtersRequest = null;
        console.error("Could not load explorer filters:", error);
      });
    }
  }
  app.add(module).on("focus", loadFilters);

  function populate(values) {
    root.val(values.doctype || "");
    depth.val(values.depth || 1);
    direction.val(["both", "incoming", "outgoing"].includes(values.direction) ? values.direction : "outgoing");
    child.prop("checked", Number(values.include_child_tables) === 1);
    inferred.prop("checked", Number(values.include_inferred) === 1);
    setOption(app, values.app);
    setOption(module, values.module);
    layout.val(layout.find("option").toArray().some((option) => option.value === values.layout) ? values.layout : "hierarchical");
  }

  function readControls() {
    return {
      doctype: String(root.val() || "").trim(),
      depth: Number(depth.val()),
      direction: direction.val(),
      include_child_tables: Number(child.is(":checked")),
      include_inferred: Number(inferred.is(":checked")),
      app: app.val(),
      module: module.val(),
    };
  }

  function replaceUrl() {
    const query = new URLSearchParams({ ...state.values, layout: layout.val() });
    for (const key of ["app", "module"]) {
      if (!query.get(key)) query.delete(key);
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + "?" + query);
  }

  function zoom(factor) {
    if (!state.cy) return;
    const level = Math.min(3, Math.max(0.15, state.cy.zoom() * factor));
    state.cy.zoom({ level, renderedPosition: { x: graphBox.clientWidth / 2, y: graphBox.clientHeight / 2 } });
  }

  function inspectNode(name) {
    const node = state.cy.getElementById(name);
    details.empty().append($("<strong>").text(name));
    const meta = [node.data("kind"), node.data("app"), node.data("module")].filter(Boolean);
    details.append($("<div>").text(meta.join(" · ")));
    for (const field of node.data("dynamic_links") || []) {
      const targets = field.targets.length ? field.targets.join(", ") : __("target set per record");
      details.append($("<div>").text(__("Dynamic Link {0} via {1} · {2}", [field.fieldname, field.selector, targets])));
    }
    const row = $('<div style="display:flex;gap:8px;margin-top:6px"></div>').appendTo(details);
    button(row, __("Open DocType"), () => frappe.set_route("Form", "DocType", name));
    button(row, __("Expand one hop"), () => explore({ anchor: name }))
      .prop("disabled", state.result.expanded.includes(name) || state.result.expanded.length >= 50);
  }

  let bundle;
  function loadBundle() {
    if (!bundle) {
      bundle = Promise.resolve(frappe.require("dependency_explorer.bundle.js")).then(() => {
        if (typeof window.frappeERDependencyRenderGraph !== "function") {
          throw new Error("Dependency explorer bundle did not initialize");
        }
      }).catch((error) => {
        bundle = null;
        throw error;
      });
    }
    return bundle;
  }

  function restoreLayout(saved) {
    const cy = state.cy;
    if (!saved) {
      cy.fit(undefined, 35);
      return;
    }
    cy.nodes().positions((node) => Object.hasOwn(saved.positions, node.id()) ? saved.positions[node.id()] : node.position());
    cy.viewport({ zoom: saved.zoom, pan: saved.pan });
  }

  async function explore({ anchor, saved } = {}) {
    if (state.loading) return false;
    const values = anchor ? state.values : readControls();
    if (!values.doctype || !Number.isInteger(values.depth) || values.depth < 1 || values.depth > 6) {
      frappe.msgprint(__("Choose a root DocType and a depth between 1 and 6."));
      return false;
    }
    const expanded = anchor ? [...state.result.expanded, anchor] : saved?.expanded || [];
    state.loading = true;
    exploreButton.prop("disabled", true);
    try {
      await loadBundle();
      const { message: result } = await frappe.call({
        method: api + "get_dependency_graph",
        args: { ...values, expanded: JSON.stringify(expanded) },
        freeze: true,
      });
      if (!result) return false;
      const previousCount = state.result?.nodes.length || 0;
      state.result = result;
      if (anchor) {
        window.frappeERDependencyUpdateGraph(state.cy, result, anchor);
        if (state.cy.getElementById(anchor).nonempty()) inspectNode(anchor);
        if (result.nodes.length === previousCount) {
          frappe.show_alert(__("No additional visible DocTypes."));
        }
      } else {
        state.cy?.destroy();
        state.values = values;
        state.view = null;
        state.counts.clear();
        details.text(__("Select a DocType to expand it, or select a connection to inspect its relationship."));
        state.cy = window.frappeERDependencyRenderGraph(graphBox, result, inspectNode, layout.val(),
          (edge) => window.frappeERDependencyRelationshipInspector(details, edge));
        state.cy.on("dbltap", "node", ({ target }) => frappe.set_route("Form", "DocType", target.id()));
        if (!exportActions.children().length) {
          exportActions.append(...window.frappeERDependencyExportButtons(() => state.cy, () => state.result.root));
        }
        state.cy.resize();
        restoreLayout(saved);
        replaceUrl();
      }
      resetSearch();
      summary.text(window.frappeERDependencyGraphSummary(result));
      refreshCounts();
      return true;
    } catch (error) {
      console.error("Dependency explorer:", error);
      if (!error?.responseJSON?._server_messages) frappe.msgprint(__("Unable to load DocType dependencies."));
      return false;
    } finally {
      state.loading = false;
      exploreButton.prop("disabled", false);
    }
  }

  let matchIndex = -1;
  let matches = [];
  function resetSearch() {
    matchIndex = -1;
    matches = [];
    state.cy?.nodes().removeClass("search-match search-current");
    findCount.text("");
  }

  function navigateMatches(step) {
    if (!state.cy) return;
    const query = String(find.val() || "").trim().toLocaleLowerCase();
    if (!query) return;
    if (!matches.length) {
      matches = state.cy.nodes().filter((node) => node.data("label").toLocaleLowerCase().includes(query))
        .toArray().sort((a, b) => a.data("label").localeCompare(b.data("label")));
      state.cy.collection(matches).addClass("search-match");
    }
    if (!matches.length) {
      findCount.text(__("0 matches"));
      return;
    }
    matches[matchIndex]?.removeClass("search-current");
    matchIndex = matchIndex === -1 ? (step > 0 ? 0 : matches.length - 1)
      : (matchIndex + step + matches.length) % matches.length;
    const node = matches[matchIndex].addClass("search-current");
    state.cy.stop().animate({
      center: { eles: node },
      zoom: Math.min(1.5, Math.max(state.cy.zoom(), 0.8)),
    }, { duration: 180 });
    findCount.text((matchIndex + 1) + " / " + matches.length);
  }

  function applyCounts() {
    const show = counts.is(":checked");
    if (!state.cy) return;
    state.cy.batch(() => state.cy.nodes().forEach((node) => {
      const total = state.counts.get(node.id());
      node.data("displayLabel", node.data("label") + (show && total != null ? "\n" + total.toLocaleString() : ""));
    }));
  }

  async function refreshCounts() {
    const run = ++state.countRun;
    applyCounts();
    if (!state.cy || !counts.is(":checked")) return;
    const pending = state.cy.nodes().filter((node) => !state.counts.has(node.id())).map((node) => node.id());
    try {
      for (let start = 0; start < pending.length; start += 20) {
        const { message } = await frappe.call({
          method: api + "get_document_counts",
          args: { doctypes: JSON.stringify(pending.slice(start, start + 20)) },
        });
        if (run !== state.countRun) return;
        Object.entries(message || {}).forEach(([name, total]) => state.counts.set(name, total));
        applyCounts();
      }
    } catch (error) {
      if (run !== state.countRun) return;
      console.error("Dependency explorer counts:", error);
      frappe.show_alert({ message: __("Some document counts could not be loaded."), indicator: "orange" });
    }
  }

  function saveView(view, refresh) {
    const cy = state.cy;
    if (!cy) {
      frappe.msgprint(__("Explore a graph before saving a view."));
      return;
    }
    const positions = Object.fromEntries(cy.nodes().map((node) => [node.id(), node.position()]));
    const configuration = {
      ...state.values, layout: layout.val(), expanded: state.result.expanded, positions,
      pan: cy.pan(), zoom: cy.zoom(),
    };
    frappe.prompt([{ fieldname: "title", label: __("View name"), fieldtype: "Data", reqd: 1, default: view?.title }],
      async ({ title }) => {
        try {
          const { message } = await frappe.call({
            method: viewsApi + "save_view",
            args: { name: view?.name, title, configuration: JSON.stringify(configuration) },
          });
          if (state.cy === cy && message) state.view = message;
          refresh();
        } catch (error) {
          console.error("Could not save explorer view:", error);
        }
      }, __("Save graph view"), __("Save"));
  }

  function openViews() {
    const dialog = new frappe.ui.Dialog({
      title: __("Saved graph views"),
      fields: [{ fieldname: "views", fieldtype: "HTML" }],
    });
    const content = dialog.fields_dict.views.$wrapper;
    const toolbar = $('<div style="display:flex;gap:8px;margin-bottom:8px"></div>').appendTo(content);
    const search = $('<input class="form-control input-sm" type="search">').attr("aria-label", __("Search saved views")).appendTo(toolbar);
    button(toolbar, __("Find"), () => refresh());
    button(toolbar, __("Save as new"), () => saveView(null, refresh));
    const update = button(toolbar, __("Update loaded view"), () => saveView(state.view, refresh));
    const rows = $("<div>").appendTo(content);
    let version = 0;

    async function refresh(start = 0) {
      const request = ++version;
      update.prop("disabled", !state.view);
      try {
        const { message } = await frappe.call({ method: viewsApi + "list_views", args: { start, search: search.val() } });
        if (version !== request) return;
        rows.empty();
        if (!message?.length) rows.append($("<p>").text(__("No saved views.")));
        for (const view of message || []) {
          const row = $('<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0"></div>').appendTo(rows);
          button(row, view.view_title, async () => {
            try {
              const { message: saved } = await frappe.call({ method: viewsApi + "load_view", args: { name: view.name } });
              const previous = { ...readControls(), layout: layout.val() };
              populate(saved.configuration);
              if (await explore({ saved: saved.configuration })) {
                state.view = saved;
                dialog.hide();
              } else {
                populate(previous);
              }
            } catch (error) {
              console.error("Could not load explorer view:", error);
            }
          });
          button(row, __("Delete"), () => frappe.confirm(__("Delete this saved view?"), async () => {
            try {
              await frappe.call({ method: viewsApi + "delete_view", args: { name: view.name } });
              if (state.view?.name === view.name) state.view = null;
              refresh(start);
            } catch (error) {
              console.error("Could not delete explorer view:", error);
            }
          }));
        }
        if (start) button(rows, __("Previous page"), () => refresh(Math.max(0, start - 30)));
        if (message?.length === 30) button(rows, __("Next page"), () => refresh(start + 30));
      } catch (error) {
        console.error("Could not list explorer views:", error);
      }
    }

    search.on("keydown", (event) => { if (event.key === "Enter") refresh(); });
    dialog.show();
    refresh();
  }

  counts.on("change", () => {
    state.counts.clear();
    refreshCounts();
  });
  find.on("input", resetSearch).on("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      navigateMatches(event.shiftKey ? -1 : 1);
    }
  });
  layout.on("change", () => {
    if (!state.cy) return;
    window.frappeERDependencyApplyLayout(state.cy, state.result.root, layout.val());
    replaceUrl();
  });
  root.on("keydown", (event) => { if (event.key === "Enter") explore(); });
  const resize = new ResizeObserver(() => state.cy?.resize());
  resize.observe(graphBox);

  async function initialize() {
    exploreButton.prop("disabled", true);
    let defaults;
    try {
      ({ message: defaults } = await frappe.call({ method: api + "get_explorer_settings" }));
    } catch (error) {
      console.warn("Explorer settings unavailable:", error);
    }
    populate({ ...defaults, ...Object.fromEntries(new URLSearchParams(window.location.search)) });
    exploreButton.prop("disabled", false);
    if (root.val()) explore();
  }
  initialize();
};

frappe.pages["doctype-dependency-explorer"].on_page_show = function (wrapper) {
  wrapper._dependencyExplorer?.cy?.resize();
};
