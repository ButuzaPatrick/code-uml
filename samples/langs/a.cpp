#include "util.h"
namespace ns {
class Toy { public: void squeak() {} };
class Base { protected: int count; public: virtual void speak(bool loud) = 0; static void step(); Base(); ~Base() {} };
class Dog : public Base { Toy toy; public: Dog(Toy t) : toy(t) {} void speak(bool loud) override; };
void Dog::speak(bool loud) { this->toy.squeak(); step(); Base::step(); Dog d(toy); auto e = new Dog(toy); e->speak(true); }
}
template<typename T> T id(T x) { return x; }
int main() { ns::Dog d{ns::Toy()}; d.speak(true); id<int>(3); return 0; }
