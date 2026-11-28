import { ViewElement, html, type Template } from "@earkeep/framework";

/** Renders whatever template its ViewModel returns: used to test templates. */
export interface TemplateHostViewModel {
  render(): Template;
}

export class TemplateHost extends ViewElement<TemplateHostViewModel> {
  render(vm: TemplateHostViewModel) {
    return vm.render();
  }
}

