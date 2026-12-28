import Foundation
protocol Animal { func speak(loud: Bool) -> String }
class Base: Animal { private var count: Int = 0
 func speak(loud: Bool) -> String { step(); return "" }
 static func step() {} }
class Dog: Base { let toy: Toy
 init(toy: Toy) { self.toy = toy }
 func bark(_ x: Int) { self.toy.squeak(); let d = Dog(toy: toy); d.speak(loud: true); go(x: 1) } }
struct Toy { func squeak() {} }
enum Color { case red, green }
extension Dog { func more() {} }
func go(x: Int) -> Int { return x }
