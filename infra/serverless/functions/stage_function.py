#!/usr/bin/env python3
"""Stage one function with the @pixelwar/shared package, ready to be zipped and deployed.

Cloud Build only sees the function's own zip, so `file:../../shared` would point outside it.
The function is copied to <out>, the shared package to <out>/shared, and the dependency is
rewritten to `file:shared` in package.json and package-lock.json, so `npm ci` stays exact.

Terraform runs it through the `external` data source (JSON query on stdin, JSON on stdout):
  {"source": "<bot/fn dir>", "shared": "<shared dir>", "out": "<staging dir>"}
By hand:
  python3 stage_function.py --source ../../../app/functions/bot/draw-pixel \
      --shared ../../../app/functions/shared --out .build/functions/draw-pixel [--dry-run]
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

LOCAL_DEPENDENCY = '"file:../../shared"'
STAGED_DEPENDENCY = '"file:shared"'
SKIPPED = shutil.ignore_patterns("node_modules", "*.test.js")


def shared_files(shared):
    manifest = json.loads((shared / "package.json").read_text(encoding="utf-8"))
    return ["package.json", *manifest["files"]]


def rewrite_dependency(path, dry_run):
    text = path.read_text(encoding="utf-8")
    if LOCAL_DEPENDENCY not in text:
        raise SystemExit(f"{path} does not depend on {LOCAL_DEPENDENCY}")
    print(f"rewrite {path}: {LOCAL_DEPENDENCY} -> {STAGED_DEPENDENCY}", file=sys.stderr)
    if dry_run:
        return
    path.write_text(text.replace(LOCAL_DEPENDENCY, STAGED_DEPENDENCY), encoding="utf-8")


def stage(source, shared, out, dry_run=False):
    source, shared, out = Path(source).resolve(), Path(shared).resolve(), Path(out).resolve()
    print(f"stage {source} + {shared} -> {out}", file=sys.stderr)
    if not dry_run:
        shutil.rmtree(out, ignore_errors=True)
        shutil.copytree(source, out, ignore=SKIPPED)
        (out / "shared").mkdir()
        for name in shared_files(shared):
            shutil.copy2(shared / name, out / "shared" / name)
    for name in ("package.json", "package-lock.json"):
        rewrite_dependency((source if dry_run else out) / name, dry_run)
    return out


def main():
    if len(sys.argv) == 1:
        query = json.load(sys.stdin)
        out = stage(query["source"], query["shared"], query["out"])
        json.dump({"dir": str(out)}, sys.stdout)
        return
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True)
    parser.add_argument("--shared", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--dry-run", action="store_true", help="print what would be done, write nothing")
    args = parser.parse_args()
    print(stage(args.source, args.shared, args.out, args.dry_run))


if __name__ == "__main__":
    main()
