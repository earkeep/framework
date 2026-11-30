export interface Person {
  name: string;
}

export class Directory {
  people = new Map<string, Person>();
  tags = new Set<string>();

  get size() {
    return this.people.size;
  }

  get names() {
    return [...this.people.values()]
      .map((p) => p.name)
      .sort()
      .join(",");
  }
}
