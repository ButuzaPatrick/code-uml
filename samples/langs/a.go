package main
import "x/util"
type Animal interface { Speak(loud bool) string }
type Base struct { count int }
type Dog struct { Base; toy *Toy; Name string }
type Toy struct{}
func (t *Toy) Squeak() {}
func (d *Dog) Speak(loud bool) string { d.toy.Squeak(); return util.Help() }
func NewDog(n string) (*Dog, error) { d := &Dog{Name: n}; d.Speak(true); return d, nil }
func main() { NewDog("x"); f := func() {}; f() }
