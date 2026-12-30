"""Shows what differs in a minified file by splitting it into statements. Usage: pieces.py DIFF [MAX]"""
import difflib, re, sys

old, new = [], []
for line in open(sys.argv[1], errors="replace"):
    if line.startswith(("--- ", "+++ ")):
        continue
    if line[0] == "-":
        old.append(line[1:])
    elif line[0] == "+":
        new.append(line[1:])
split = lambda s: [p for p in re.split(r"(?<=[;{}])", "".join(s)) if p.strip()]
a, b = split(old), split(new)
limit = int(sys.argv[2]) if len(sys.argv) > 2 else 12
ops = [o for o in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if o[0] != "equal"] if max(len(a), len(b)) < 60000 else []
print(f"{sys.argv[1].split('/')[-1]}: {len(a)} pieces released, {len(b)} rebuilt, {len(ops)} places differ")
for _, i, j, k, l in ops[:limit]:
    print("   released:", "".join(a[i:j]).strip()[:230] or "(nothing)")
    print("   rebuilt: ", "".join(b[k:l]).strip()[:230] or "(nothing)")
