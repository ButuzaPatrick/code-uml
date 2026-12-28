#include "util.h"
struct point { int x; char *name; };
typedef struct { int w; } Box;
enum color { RED, GREEN };
static int add(int a, int b);
static int add(int a, int b) { return a + b; }
char *name_of(struct point *p) { add(1, 2); return p->name; }
int main(void) { struct point p; name_of(&p); return add(1,2); }
