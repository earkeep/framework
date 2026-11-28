#!/bin/sh
# Three rounds of vanilla, Solid and Earkeep, each started on a quiet machine.
cd "$(dirname "$0")"
node build.mjs earkeep >/dev/null 2>&1
for round in 1 2 3; do
  until [ "$(uptime | sed -E 's/.*load averages?: ([0-9]+)[.,].*/\1/')" -lt 4 ]; do sleep 30; done
  echo "round $round start: $(uptime)"
  node run.mjs --runs 15 --fw vanilla,solid,earkeep 2>/dev/null | tail -12
  echo "round $round end: $(uptime)"
done
