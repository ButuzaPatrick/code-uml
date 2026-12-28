from .util import helper as h
import os
class Base:
    size: int = 0
    def run(self): return self.step()
    def step(self): pass
class Dog(Base):
    def __init__(self, name: str, tail=1):
        self.name = name
        self.toy = Toy()
    async def _bark(self, *args) -> str:
        self.toy.squeak()
        super().run()
        return h(self.name)
    @staticmethod
    def make(): return Dog("x")
class Toy:
    def squeak(self): print("hi")
def main():
    d = Dog("rex")
    d._bark()
    def inner(): return main()
    inner()
main()
