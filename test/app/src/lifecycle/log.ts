/** Test helpers shared by the lifecycle fixtures: a log and named gates to release async work. */
export const log: string[] = [];

type Gate = { promise: Promise<void>; open(): void; fail(error: Error): void };
const gates = new Map<string, Gate>();

function gateFor(name: string): Gate {
  let gate = gates.get(name);
  if (!gate) {
    let open!: () => void;
    let fail!: (error: Error) => void;
    const promise = new Promise<void>((resolve, reject) => {
      open = resolve;
      fail = reject;
    });
    gate = { promise, open, fail };
    gates.set(name, gate);
  }
  return gate;
}

export const gate = (name: string) => gateFor(name).promise;
export const open = (name: string) => gateFor(name).open();
export const fail = (name: string, error: Error) => gateFor(name).fail(error);

export function reset() {
  log.length = 0;
  gates.clear();
}
