import { log } from '../utils';

export interface PaymentGateway { charge(card: string, amount: number): Promise<string>; }

export class StripeGateway implements PaymentGateway {
  async charge(card: string, amount: number): Promise<string> { return this.send({ card, amount }); }
  private async send(body: object): Promise<string> { log(JSON.stringify(body)); return 'receipt-1'; }
}
export class FakeGateway implements PaymentGateway {
  async charge(): Promise<string> { return 'fake'; }
}
