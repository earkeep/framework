<script>
  import { buildLabels } from "../../shared/data.js";

  class Row {
    id;
    label = $state("");
    constructor(id, label) {
      this.id = id;
      this.label = label;
    }
  }
  const build = (count) => buildLabels(count).map((d) => new Row(d.id, d.label));

  let data = $state.raw([]);
  let selected = $state();

  const add = () => (data = [...data, ...build(1000)]);
  const clear = () => (data = []);
  const partialUpdate = () => {
    for (let i = 0; i < data.length; i += 10) data[i].label += " !!!";
  };
  const remove = (row) => {
    const clone = data.slice();
    clone.splice(clone.indexOf(row), 1);
    data = clone;
  };
  const run = () => (data = build(1000));
  const runLots = () => (data = build(10000));
  const swapRows = () => {
    if (data.length > 998) {
      const clone = data.slice();
      const tmp = clone[1];
      clone[1] = clone[998];
      clone[998] = tmp;
      data = clone;
    }
  };
</script>

<div class="container">
  <div class="jumbotron">
    <h1>Svelte</h1>
    <div class="buttons">
      <button type="button" class="btn" id="run" onclick={run}>Create 1,000 rows</button>
      <button type="button" class="btn" id="runlots" onclick={runLots}>Create 10,000 rows</button>
      <button type="button" class="btn" id="add" onclick={add}>Append 1,000 rows</button>
      <button type="button" class="btn" id="update" onclick={partialUpdate}>Update every 10th row</button>
      <button type="button" class="btn" id="clear" onclick={clear}>Clear</button>
      <button type="button" class="btn" id="swaprows" onclick={swapRows}>Swap Rows</button>
    </div>
  </div>
  <table class="table table-hover table-striped test-data">
    <tbody>
      {#each data as row (row.id)}
        <tr class={selected === row.id ? "danger" : ""}>
          <td class="col-md-1">{row.id}</td>
          <td class="col-md-4"><a onclick={() => (selected = row.id)}>{row.label}</a></td>
          <td class="col-md-1"><a onclick={() => remove(row)}><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>
          <td class="col-md-6"></td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
