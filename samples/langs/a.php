<?php
namespace X;
use X\Util;
interface Animal { public function speak(bool $loud): void; }
abstract class Base implements Animal { private int $count = 0; protected static function step() { Util::help(); } }
class Dog extends Base { use Walks; private Toy $toy; public function __construct(Toy $t) { $this->toy = $t; } public function speak(bool $loud): void { self::step(); $this->toy->squeak(); parent::step(); $d = new Dog($t); $d->speak(true); go(1); } }
class Toy { function squeak() {} }
trait Walks { function walk() {} }
function go(int $x): int { return $x; }
