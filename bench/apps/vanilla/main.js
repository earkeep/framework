import { buildLabels } from "../../shared/data.js";

const main = document.getElementById("main");
main.innerHTML = `<div class="container"><div class="jumbotron"><h1>Vanilla</h1><div class="buttons">
<button type="button" class="btn" id="run">Create 1,000 rows</button>
<button type="button" class="btn" id="runlots">Create 10,000 rows</button>
<button type="button" class="btn" id="add">Append 1,000 rows</button>
<button type="button" class="btn" id="update">Update every 10th row</button>
<button type="button" class="btn" id="clear">Clear</button>
<button type="button" class="btn" id="swaprows">Swap Rows</button>
</div></div><table class="table table-hover table-striped test-data"><tbody id="tbody"></tbody></table></div>`;

const tbody = document.getElementById("tbody");
const rowTemplate = document.createElement("template");
rowTemplate.innerHTML = '<tr><td class="col-md-1"> </td><td class="col-md-4"><a> </a></td><td class="col-md-1"><a><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td><td class="col-md-6"></td></tr>';
const proto = rowTemplate.content.firstChild;

let data = [];
let rows = [];
let selected = null;

function createRow(item) {
  const tr = proto.cloneNode(true);
  const td1 = tr.firstChild;
  td1.firstChild.nodeValue = item.id;
  const a = td1.nextSibling.firstChild;
  a.firstChild.nodeValue = item.label;
  tr.__item = item;
  tr.__label = a.firstChild;
  return tr;
}

function append(items) {
  const fragment = document.createDocumentFragment();
  for (const item of items) {
    const tr = createRow(item);
    rows.push(tr);
    fragment.appendChild(tr);
  }
  data = data.concat(items);
  tbody.appendChild(fragment);
}

function clear() {
  tbody.textContent = "";
  data = [];
  rows = [];
  selected = null;
}

const actions = {
  run() {
    clear();
    append(buildLabels(1000));
  },
  runlots() {
    clear();
    append(buildLabels(10000));
  },
  add() {
    append(buildLabels(1000));
  },
  update() {
    for (let i = 0; i < data.length; i += 10) {
      data[i].label += " !!!";
      rows[i].__label.nodeValue = data[i].label;
    }
  },
  clear,
  swaprows() {
    if (rows.length > 998) {
      const a = rows[1];
      const b = rows[998];
      const afterB = b.nextSibling;
      tbody.insertBefore(b, a);
      tbody.insertBefore(a, afterB);
      rows[1] = b;
      rows[998] = a;
      [data[1], data[998]] = [data[998], data[1]];
    }
  },
};

main.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (button && actions[button.id]) {
    e.preventDefault();
    actions[button.id]();
    return;
  }
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  const tr = a.closest("tr");
  if (a.parentNode.classList.contains("col-md-4")) {
    if (selected) selected.className = "";
    tr.className = "danger";
    selected = tr;
  } else {
    const index = rows.indexOf(tr);
    rows.splice(index, 1);
    data.splice(index, 1);
    tr.remove();
  }
});
