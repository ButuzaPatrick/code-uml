import def, { helper as h } from './util';
export interface Animal { name: string; speak(loud: boolean): void; }
export abstract class Base implements Animal {
  private count: number = 0;
  constructor(public name: string, protected toy: Toy) {}
  speak(loud: boolean): void { this.step(); this.toy.squeak(); }
  protected static async step(): Promise<void> { h(1); }
}
class Dog extends Base { bark = () => { super.speak(true); } }
class Toy { squeak() {} }
enum Color { Red, Green }
export const main = async (a: Dog): Promise<void> => { const d = new Dog('x', new Toy()); d.bark(); a.speak(true); go(); };
function go<T>(x?: T) { [1].map(helper2); }
const helper2 = function () { return def.foo(); };
type P = { a: string };
