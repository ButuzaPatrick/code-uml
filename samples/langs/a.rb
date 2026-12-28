require_relative 'util'
module Walks
  def walk; end
end
class Base
  attr_reader :name
  def speak(loud = true); step; end
  def self.make(x) new(x) end
  private
  def step; helper(1); end
end
class Dog < Base
  include Walks
  def initialize(name)
    @name = name
    @toy = Toy.new
  end
  def bark; @toy.squeak; self.speak(true); d = Dog.new('x'); d.bark; end
end
class Toy; def squeak; end; end
def helper(x) puts x end
