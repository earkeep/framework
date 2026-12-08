import { Counter } from "./counter";

export class Shape {
  name = "shape";

  get label() {
    return `${this.name}`;
  }
}

export class Circle extends Shape {
  radius = 1;

  get area() {
    return Math.round(Math.PI * this.radius * this.radius);
  }

  get label() {
    return `${super.label}(${this.radius})`;
  }
}

export class Holder {
  child = new Counter();
  when = new Date(0);
}

export class Temperature {
  celsius = 0;

  get fahrenheit() {
    return (this.celsius * 9) / 5 + 32;
  }

  set fahrenheit(value: number) {
    this.celsius = ((value - 32) * 5) / 9;
  }
}

/** Instances differ in their own fields: one is assigned only when given. */
export class Flexible {
  declare extra: number;
  base = 1;
  constructor(extra?: number) {
    if (extra !== undefined) this.extra = extra;
  }
}

/** Instances have as many own fields as each other, but not the same ones. */
export class Either {
  declare left: number;
  declare right: number;
  constructor(side: "left" | "right") {
    if (side === "left") this.left = 1;
    else this.right = 1;
  }
}

/** Closes itself to new properties. */
export class Closed {
  value = 1;
  constructor() {
    Object.preventExtensions(this);
  }
}
