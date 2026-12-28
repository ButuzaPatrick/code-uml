using System;
namespace X.Y {
interface IAnimal { void Speak(bool loud); }
abstract class Base : IAnimal { private int count = 0; public string Name { get; set; } public void Speak(bool loud) { Step(); } protected static void Step() { Util.Help(); } }
class Dog : Base, IAnimal { Toy toy; public Dog(Toy t) : base() { this.toy = t; } public async Task<int> Bark() { this.toy.Squeak(); var d = new Dog(toy); d.Speak(true); return Calc(1); } int Calc(int x) => x; }
class Toy { public void Squeak() {} }
struct P { int x; } enum Color { Red, Green } record R(int A);
}
