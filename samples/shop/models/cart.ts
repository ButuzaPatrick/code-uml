import { Product } from './product';
import { formatMoney, round } from '../utils';

export enum CartState { Open, Paid }

/** Holds the products a customer wants to buy. */
export class Cart {
  private lines: Product[] = [];
  private state = CartState.Open;

  add(product: Product, count = 1): void {
    this.assertOpen();
    for (let i = 0; i < count; i++) this.lines.push(product);
  }
  subtotal(): number { return round(this.lines.reduce((sum, p) => sum + p.price(), 0)); }
  tax(rate: number): number { return round(this.subtotal() * rate); }
  total(rate: number): number { return this.subtotal() + this.tax(rate); }
  summary(): string { return formatMoney(this.total(0.2)); }
  close(): void { this.assertOpen(); this.state = CartState.Paid; }
  private assertOpen(): void { if (this.state !== CartState.Open) throw new Error('Cart is closed'); }
}
