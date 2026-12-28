export interface Priced { price(): number; }

/** Something the shop sells. */
export class Product implements Priced {
  constructor(public readonly id: string, public name: string, private cents: number) {}
  price(): number { return this.cents / 100; }
  rename(name: string): void { this.name = name; }
}

export class DiscountedProduct extends Product {
  constructor(id: string, name: string, cents: number, private percent: number) { super(id, name, cents); }
  price(): number { return super.price() * (1 - this.percent / 100); }
}
