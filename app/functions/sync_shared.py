#!/usr/bin/env python3
"""Refresh the copy of @pixelwar/shared installed in each function, after changing app/functions/shared.

Functions install the package as a copy (install-links=true). `npm install` keeps that copy as long as
the version number is unchanged, and trusts the dependency list the lockfile recorded for it, so an
edit to shared/ never reaches the functions on its own. This removes each function's copy and its
lockfile entry, then runs `npm install`, which copies the package again and installs and locks any
dependency it gained.

Usage:
  python3 sync_shared.py                  # every function under bot/
  python3 sync_shared.py draw-pixel       # only these functions
  python3 sync_shared.py --dry-run
"""
import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

FUNCTIONS = Path(__file__).resolve().parent / "bot"
PACKAGE = "@pixelwar/shared"


def uses_shared(folder):
    manifest = folder / "package.json"
    return manifest.is_file() and PACKAGE in json.loads(manifest.read_text(encoding="utf-8")).get("dependencies", {})


def forget_locked_copy(lockfile):
    if not lockfile.is_file():
        return
    lock = json.loads(lockfile.read_text(encoding="utf-8"))
    if lock.get("packages", {}).pop(f"node_modules/{PACKAGE}", None) is not None:
        lockfile.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")


def sync(folder, dry_run):
    copy = folder / "node_modules" / PACKAGE
    npm = shutil.which("npm") or "npm"
    print(f"{folder.name}: remove {copy.relative_to(folder)} and its lockfile entry, npm install", flush=True)
    if dry_run:
        return
    shutil.rmtree(copy, ignore_errors=True)
    forget_locked_copy(folder / "package-lock.json")
    subprocess.run([npm, "install", "--no-audit", "--no-fund"], cwd=folder, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("functions", nargs="*", help="function folder names under bot/ (default: all)")
    parser.add_argument("--dry-run", action="store_true", help="print what would be done, change nothing")
    args = parser.parse_args()

    folders = [FUNCTIONS / name for name in args.functions] or sorted(FUNCTIONS.iterdir())
    targets = [folder for folder in folders if uses_shared(folder)]
    unknown = [folder.name for folder in folders if args.functions and folder not in targets]
    if unknown:
        sys.exit(f"not a function using {PACKAGE}: {', '.join(unknown)}")
    for folder in targets:
        sync(folder, args.dry_run)


if __name__ == "__main__":
    main()
