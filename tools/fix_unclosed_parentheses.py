#!/usr/bin/env python3
"""Repair card names that got their own name repeated inside a bracket, with the bracket left open:

    "Sandy (Sandy (SDV)"  ->  "Sandy (SDV)"

That is: the name, then " (", then the original name again. The script removes the extra "Name (" at the start.
Cards with an unclosed bracket that do not fit this pattern are only listed, never changed.

Uses the running KeyPix backend, so every rename keeps the card's place, tier and image.
Nothing changes unless --apply is given; without it the script only prints what it would do.

    python tools/fix_unclosed_parentheses.py            # preview
    python tools/fix_unclosed_parentheses.py --apply    # rename the cards
    python tools/fix_unclosed_parentheses.py --api http://localhost:8000
"""
import argparse
import json
import sys
import urllib.error
import urllib.request


def call(api: str, path: str, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request(
        api + path, data=data, headers={"Content-Type": "application/json"}, method="GET" if data is None else "POST"
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def unclosed(name: str) -> bool:
    depth = 0
    for char in name:
        if char == "(":
            depth += 1
        elif char == ")" and depth:
            depth -= 1
    return depth > 0


def balanced(name: str) -> bool:
    depth = 0
    for char in name:
        depth += 1 if char == "(" else -1 if char == ")" else 0
        if depth < 0:
            return False
    return depth == 0


def repaired(name: str):
    """Returns the fixed name, or None when the name does not follow the repeated-name pattern."""
    if not unclosed(name):
        return name
    # "<A> (<A>..." with A = the shortest prefix that is repeated right after the first " ("
    for end in range(1, len(name)):
        if name[end : end + 2] != " (":
            continue
        prefix = name[:end]
        rest = name[end + 2 :]
        if rest.startswith(prefix):
            return rest if balanced(rest) else None
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default="http://localhost:8000", help="backend address (default %(default)s)")
    parser.add_argument("--apply", action="store_true", help="rename the cards (default: preview only)")
    args = parser.parse_args()
    api = args.api.rstrip("/")

    try:
        board = call(api, "/api/v1/board")
    except (urllib.error.URLError, OSError) as error:
        print(f"Could not reach the backend at {api}: {error}")
        return 1

    names = [name for row in board["grid"] for name in row if name] + list(board["todos"])
    broken = [(name, repaired(name)) for name in names if unclosed(name)]
    if not broken:
        print("No cards with an unclosed bracket found.")
        return 0

    taken = {name.casefold() for name in names}
    print(f"{len(broken)} card(s) with an unclosed bracket:")
    failed = 0
    for old, new in broken:
        if new is None:
            print(f"  {old!r}   NOT RECOGNISED, left alone")
            failed += 1
            continue
        line = f"  {old!r} -> {new!r}"
        if new.casefold() in taken:
            print(line + "   SKIPPED: a card with that name already exists")
            failed += 1
            continue
        if not args.apply:
            print(line)
            continue
        try:
            call(api, "/api/v1/board/rename", {"name": old, "new_name": new})
            taken.add(new.casefold())
            print(line + "   renamed")
        except urllib.error.HTTPError as error:
            print(line + f"   FAILED: {error.code} {error.read().decode(errors='replace')}")
            failed += 1
    if not args.apply:
        print("\nPreview only. Run again with --apply to rename them.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
