export interface Card {
  id: number;
  title: string;
  done: boolean;
  labels: string[];
}

export class Board {
  cards: Card[] = [];
  meta: { title: string; owner: { name: string }; extra: Record<string, string> } = {
    title: "Board",
    owner: { name: "Ada" },
    extra: {},
  };
  grid: number[][] = [
    [0, 0],
    [0, 0],
  ];
  #nextId = 1;

  get open() {
    return this.cards.filter((c) => !c.done);
  }

  get titles() {
    return this.cards.map((c) => c.title).join(",");
  }

  add(title: string) {
    const card = { id: this.#nextId++, title, done: false, labels: [] };
    this.cards.push(card);
    return card;
  }

  complete(id: number) {
    const card = this.cards.find((c) => c.id === id);
    if (card) card.done = true;
  }
}
