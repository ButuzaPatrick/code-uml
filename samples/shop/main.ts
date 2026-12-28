import { Cart } from './models/cart';
import { DiscountedProduct, Product } from './models/product';
import { Checkout } from './services/checkout';
import { log } from './utils';

function buildCart(): Cart {
  const cart = new Cart();
  cart.add(new Product('1', 'Tea', 450), 2);
  cart.add(new DiscountedProduct('2', 'Mug', 1200, 10));
  return cart;
}
export async function main(): Promise<void> {
  const cart = buildCart();
  log(cart.summary());
  const checkout = new Checkout(cart);
  await checkout.pay('4242424242424242').catch(onError);
}
function onError(e: Error): void { log(e.message); }
main();
