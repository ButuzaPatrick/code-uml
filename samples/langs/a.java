package x.y;
import x.z.Util;
interface Animal { void speak(boolean loud); }
abstract class Base implements Animal { private int count = 0; protected static void step() { Util.help(); } }
class Dog extends Base { Toy toy; Dog(Toy t) { super(); this.toy = t; } public void speak(boolean loud) { step(); this.toy.squeak(); Dog d = new Dog(toy); d.speak(true); } }
class Toy { void squeak() {} }
enum Color { RED, GREEN; void f() {} }
record Point(int x, int y) { int sum() { return x + y; } }
