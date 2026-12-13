import type { ItemsAppViewModel as ViewModel } from "./items_app";
import { ItemsModel } from "./items_model";

export class ItemsAppViewModel implements ViewModel {
  constructor(private model: ItemsModel) {}
  get items() {
    return this.model.items;
  }
  get loading() {
    return this.model.loading;
  }
  get note() {
    return this.model.note;
  }
  get path() {
    return location.pathname;
  }
  get user() {
    return this.model.user;
  }
  toggle(id: string) {
    this.model.toggle(id);
  }
}
