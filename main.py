"""Token launch radar entry for the make.fun bounty token-radar-01.

Writes a single short entry to /output/entry.txt (or MAKEFUN_OUTPUT_DIR).
"""
import os


ENTRY = (
    "Radar, not prophecy: this board prices what each pre-token protocol would be worth "
    "if it issued one - TVL × growth × time - and hands you a farm plan for every row. "
    "40 protocols, zero tokens, one ranking. Farm the protocol before the market farms you."
)


def main() -> None:
    out_dir = os.environ.get("MAKEFUN_OUTPUT_DIR", "/output")
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "entry.txt"), "w", encoding="utf-8") as f:
        f.write(ENTRY + "\n")


if __name__ == "__main__":
    main()
