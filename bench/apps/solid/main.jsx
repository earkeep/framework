import { createSignal, createSelector, batch, For } from "solid-js";
import { render } from "solid-js/web";
import { buildLabels } from "../../shared/data.js";

const buildData = (count) =>
  buildLabels(count).map(({ id, label }) => {
    const [get, set] = createSignal(label);
    return { id, label: get, setLabel: set };
  });

const Button = ({ id, text, fn }) => (
  <button id={id} class="btn" type="button" onClick={fn}>{text}</button>
);

const App = () => {
  const [data, setData] = createSignal([]);
  const [selected, setSelected] = createSignal(null);
  const run = () => setData(buildData(1000));
  const runLots = () => setData(buildData(10000));
  const add = () => setData((d) => [...d, ...buildData(1000)]);
  const update = () =>
    batch(() => {
      for (let i = 0, d = data(), len = d.length; i < len; i += 10) d[i].setLabel((l) => l + " !!!");
    });
  const swapRows = () => {
    const d = data().slice();
    if (d.length > 998) {
      const tmp = d[1];
      d[1] = d[998];
      d[998] = tmp;
      setData(d);
    }
  };
  const clear = () => setData([]);
  const remove = (id) => setData((d) => {
    const idx = d.findIndex((datum) => datum.id === id);
    d.splice(idx, 1);
    return [...d];
  });
  const isSelected = createSelector(selected);

  return (
    <div class="container">
      <div class="jumbotron">
        <h1>Solid</h1>
        <div class="buttons">
          <Button id="run" text="Create 1,000 rows" fn={run} />
          <Button id="runlots" text="Create 10,000 rows" fn={runLots} />
          <Button id="add" text="Append 1,000 rows" fn={add} />
          <Button id="update" text="Update every 10th row" fn={update} />
          <Button id="clear" text="Clear" fn={clear} />
          <Button id="swaprows" text="Swap Rows" fn={swapRows} />
        </div>
      </div>
      <table class="table table-hover table-striped test-data">
        <tbody>
          <For each={data()}>
            {(row) => {
              const rowId = row.id;
              return (
                <tr class={isSelected(rowId) ? "danger" : ""}>
                  <td class="col-md-1" textContent={rowId} />
                  <td class="col-md-4"><a onClick={[setSelected, rowId]} textContent={row.label()} /></td>
                  <td class="col-md-1"><a onClick={[remove, rowId]}><span class="glyphicon glyphicon-remove" aria-hidden="true" /></a></td>
                  <td class="col-md-6" />
                </tr>
              );
            }}
          </For>
        </tbody>
      </table>
    </div>
  );
};

render(App, document.getElementById("main"));
