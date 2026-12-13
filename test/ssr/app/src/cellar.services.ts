import type { CellarViewModel } from "./cellar_view.ts";

/** In a services file of its own: the server render loads it, then waits for the view to be ready. */
export class CellarViewModelImpl implements CellarViewModel {
  readonly text = "from the cellar";
}
