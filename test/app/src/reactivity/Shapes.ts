import { Counter } from "./Counter";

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
    return this.celsius * 9 / 5 + 32;
  }

  set fahrenheit(value: number) {
    this.celsius = (value - 32) * 5 / 9;
  }
}
