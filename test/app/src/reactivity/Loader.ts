export interface DataSource {
  fetch(page: number): Promise<string[]>;
}

export class Loader {
  status: "idle" | "loading" | "done" | "error" = "idle";
  data: string[] = [];
  error: string | null = null;

  constructor(private source: DataSource) {}

  get count() {
    return this.data.length;
  }

  async load(page = 1) {
    this.status = "loading";
    this.error = null;
    try {
      this.data = await this.source.fetch(page);
      this.status = "done";
    } catch (e) {
      this.error = (e as Error).message;
      this.status = "error";
    }
  }

  /** Pages arrive in any order and are appended as they come. */
  async loadPages(pages: number[]) {
    this.status = "loading";
    await Promise.all(
      pages.map(async (page) => {
        const rows = await this.source.fetch(page);
        this.data.push(...rows);
      }),
    );
    this.status = "done";
  }
}
