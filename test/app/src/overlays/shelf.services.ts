import type { Greeter, ShelfOptions } from "./types.ts";
import type { NamesModel } from "./models.ts";

export { NamesModel, ShelfTicker, ShelfViewModelImpl } from "./models.ts";

export const greeter = (model: NamesModel): Greeter => ({ greet: (name) => `hello ${name} of ${model.names.length}` });

/** A constructing function with no parameter. */
export const shelfOptions = (): ShelfOptions => ({ title: "Shelf" });

/** Not a service: a type exported beside them is left out. */
export type { Greeter } from "./types.ts";
