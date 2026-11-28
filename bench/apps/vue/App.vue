<script setup>
import { ref, shallowRef, triggerRef } from "vue";
import { buildLabels } from "../../shared/data.js";

const selected = ref();
const rows = shallowRef([]);

function setRows(update = rows.value.slice()) {
  rows.value = update;
}
function add() {
  rows.value = rows.value.concat(buildLabels(1000));
}
function remove(id) {
  rows.value.splice(rows.value.findIndex((d) => d.id === id), 1);
  triggerRef(rows);
}
function select(id) {
  selected.value = id;
}
function run() {
  setRows(buildLabels(1000));
  selected.value = undefined;
}
function update() {
  const _rows = rows.value;
  for (let i = 0; i < _rows.length; i += 10) _rows[i].label += " !!!";
  triggerRef(rows);
}
function runLots() {
  setRows(buildLabels(10000));
  selected.value = undefined;
}
function clear() {
  setRows([]);
  selected.value = undefined;
}
function swapRows() {
  const _rows = rows.value;
  if (_rows.length > 998) {
    const d1 = _rows[1];
    _rows[1] = _rows[998];
    _rows[998] = d1;
    triggerRef(rows);
  }
}
</script>

<template>
  <div class="container">
    <div class="jumbotron">
      <h1>Vue</h1>
      <div class="buttons">
        <button type="button" class="btn" id="run" @click="run">Create 1,000 rows</button>
        <button type="button" class="btn" id="runlots" @click="runLots">Create 10,000 rows</button>
        <button type="button" class="btn" id="add" @click="add">Append 1,000 rows</button>
        <button type="button" class="btn" id="update" @click="update">Update every 10th row</button>
        <button type="button" class="btn" id="clear" @click="clear">Clear</button>
        <button type="button" class="btn" id="swaprows" @click="swapRows">Swap Rows</button>
      </div>
    </div>
    <table class="table table-hover table-striped test-data">
      <tbody>
        <tr v-for="{ id, label } of rows" :key="id" :class="{ danger: id === selected }" v-memo="[label, id === selected]">
          <td class="col-md-1">{{ id }}</td>
          <td class="col-md-4"><a @click="select(id)">{{ label }}</a></td>
          <td class="col-md-1"><a @click="remove(id)"><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>
          <td class="col-md-6"></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
