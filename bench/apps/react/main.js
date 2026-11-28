import { createElement as h, memo, useReducer, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { buildLabels } from "../../shared/data.js";

function reducer(state, action) {
  const { data, selected } = state;
  switch (action.type) {
    case "RUN":
      return { data: buildLabels(1000), selected: 0 };
    case "RUN_LOTS":
      return { data: buildLabels(10000), selected: 0 };
    case "ADD":
      return { data: data.concat(buildLabels(1000)), selected };
    case "UPDATE": {
      const newData = data.slice(0);
      for (let i = 0; i < newData.length; i += 10) {
        const r = newData[i];
        newData[i] = { id: r.id, label: r.label + " !!!" };
      }
      return { data: newData, selected };
    }
    case "CLEAR":
      return { data: [], selected: 0 };
    case "SWAP_ROWS": {
      const newData = data.slice();
      if (newData.length > 998) {
        const d1 = newData[1];
        newData[1] = newData[998];
        newData[998] = d1;
      }
      return { data: newData, selected };
    }
    case "REMOVE": {
      const idx = data.findIndex((d) => d.id === action.id);
      return { data: [...data.slice(0, idx), ...data.slice(idx + 1)], selected };
    }
    case "SELECT":
      return { data, selected: action.id };
  }
  return state;
}

const Row = memo(({ selected, item, dispatch }) =>
  h("tr", { className: selected ? "danger" : "" },
    h("td", { className: "col-md-1" }, item.id),
    h("td", { className: "col-md-4" }, h("a", { onClick: () => dispatch({ type: "SELECT", id: item.id }) }, item.label)),
    h("td", { className: "col-md-1" }, h("a", { onClick: () => dispatch({ type: "REMOVE", id: item.id }) }, h("span", { className: "glyphicon glyphicon-remove", "aria-hidden": "true" }))),
    h("td", { className: "col-md-6" })),
);

const Button = ({ id, cb, title }) => h("button", { type: "button", className: "btn", id, onClick: cb }, title);

const Jumbotron = memo(({ dispatch }) =>
  h("div", { className: "jumbotron" }, h("h1", null, "React"), h("div", { className: "buttons" },
    h(Button, { id: "run", title: "Create 1,000 rows", cb: () => dispatch({ type: "RUN" }) }),
    h(Button, { id: "runlots", title: "Create 10,000 rows", cb: () => dispatch({ type: "RUN_LOTS" }) }),
    h(Button, { id: "add", title: "Append 1,000 rows", cb: () => dispatch({ type: "ADD" }) }),
    h(Button, { id: "update", title: "Update every 10th row", cb: () => dispatch({ type: "UPDATE" }) }),
    h(Button, { id: "clear", title: "Clear", cb: () => dispatch({ type: "CLEAR" }) }),
    h(Button, { id: "swaprows", title: "Swap Rows", cb: () => dispatch({ type: "SWAP_ROWS" }) }))),
  () => true,
);

function Main() {
  const [{ data, selected }, dispatch] = useReducer(reducer, { data: [], selected: 0 });
  return h("div", { className: "container" },
    h(Jumbotron, { dispatch }),
    h("table", { className: "table table-hover table-striped test-data" },
      h("tbody", null, data.map((item) => h(Row, { key: item.id, item, selected: selected === item.id, dispatch })))));
}

createRoot(document.getElementById("main")).render(h(Main));
