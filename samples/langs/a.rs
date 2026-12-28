use crate::util::help;
pub trait Animal { fn speak(&self, loud: bool); fn dflt(&self) { self.speak(true) } }
pub struct Dog { pub name: String, toy: Toy }
struct Toy;
enum Color { Red, Green(i32) }
impl Toy { fn squeak(&self) {} }
impl Dog { pub fn new(n: String) -> Self { Dog { name: n, toy: Toy } } }
impl Animal for Dog { fn speak(&self, loud: bool) { self.toy.squeak(); help(); } }
async fn go(d: &Dog) -> i32 { d.speak(true); 1 }
fn main() { let d = Dog::new("x".into()); d.speak(true); go(&d); println!("{}", 1); }
