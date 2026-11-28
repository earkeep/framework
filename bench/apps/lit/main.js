import { html, render } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { buildLabels } from "../../shared/data.js";

let data = [];
let selected = -1;

const actions = {
  run() { data = buildLabels(1000); },
  runlots() { data = buildLabels(10000); },
  add() { data = data.concat(buildLabels(1000)); },
  update() {
    for (let i = 0; i < data.length; i += 10) {
      const r = data[i];
      data[i] = { id: r.id, label: r.label + " !!!" };
    }
  },
  clear() { data = []; },
  swaprows() {
    if (data.length > 998) {
      const tmp = data[1];
      data[1] = data[998];
      data[998] = tmp;
    }
  },
};

const click = (fn) => (e) => {
  e.preventDefault();
  fn();
  update();
};
const select = (id) => { selected = id; };
const remove = (id) => { data.splice(data.findIndex((d) => d.id === id), 1); };

const button = (id, text) => html`<button type="button" class="btn" id=${id} @click=${click(actions[id])}>${text}</button>`;

const template = () => html`<div class="container">
  <div class="jumbotron"><h1>Lit</h1><div class="buttons">
    ${button("run", "Create 1,000 rows")}${button("runlots", "Create 10,000 rows")}${button("add", "Append 1,000 rows")}
    ${button("update", "Update every 10th row")}${button("clear", "Clear")}${button("swaprows", "Swap Rows")}
  </div></div>
  <table class="table table-hover table-striped test-data"><tbody>${repeat(data, (item) => item.id, (item) => html`<tr class=${item.id === selected ? "danger" : ""}>
    <td class="col-md-1">${item.id}</td>
    <td class="col-md-4"><a @click=${click(() => select(item.id))}>${item.label}</a></td>
    <td class="col-md-1"><a @click=${click(() => remove(item.id))}><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>
    <td class="col-md-6"></td></tr>`)}</tbody></table>
</div>`;

const main = document.getElementById("main");
function update() {
  render(template(), main);
}
update();
