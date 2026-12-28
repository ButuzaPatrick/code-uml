import { Cart } from '../models/cart';
import { PaymentGateway, StripeGateway } from './payments';
import * as utils from '../utils';

export class Checkout {
  constructor(private cart: Cart, private gateway: PaymentGateway = new StripeGateway()) {}

  /** Charge the customer and close the cart. */
  async pay(card: string): Promise<string> {
    this.validate(card);
    const receipt = await this.gateway.charge(card, this.cart.total(0.2));
    this.cart.close();
    utils.log(receipt);
    return receipt;
  }
  private validate(card: string): void { if (!utils.isCard(card)) this.fail('Bad card'); }
  private fail(reason: string): never { utils.log(reason); throw new Error(reason); }
}
