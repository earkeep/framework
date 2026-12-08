export class EditorSelection {
  editing: string | null = null;

  open(id: string) {
    this.editing = id;
  }

  close() {
    this.editing = null;
  }
}
