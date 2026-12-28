package x
import x.util.help
interface Animal { fun speak(loud: Boolean): String }
open class Base(val name: String) : Animal { private val count: Int = 0; override fun speak(loud: Boolean): String { step(); return name }
 fun step() { help() }
}
class Dog(name: String, private val toy: Toy) : Base(name), Animal { suspend fun bark() { this.toy.squeak(); val d = Dog("x", toy); d.speak(true) } }
class Toy {
 fun squeak() {}
 companion object {
  fun make(): Toy = Toy()
 }
}
object Single {
 fun f() {}
}
enum class Color { RED, GREEN }
fun main() { go(1); Toy.make() }
fun go(x: Int): Int = x
