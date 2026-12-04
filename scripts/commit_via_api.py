#!/usr/bin/env python3
"""Commit changed files to a branch through GitHub's GraphQL API, so GitHub signs the commit.

A `git push` from CI makes an unsigned commit, shown as Unverified on GitHub. The
createCommitOnBranch mutation makes GitHub create and sign it instead. Only the
given paths are committed, as whole files, on top of the branch's current head.

    GH_TOKEN=... python3 scripts/commit_via_api.py --branch main \\
        --message "ci(sast): refresh SAST reports [skip ci]" .sast/report
    python3 scripts/commit_via_api.py --dry-run --branch main --message test .sast/report
"""
import argparse
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

API = "https://api.github.com/graphql"
ATTEMPTS = 3

COMMIT = """
mutation($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid url } }
}"""

HEAD = """
query($owner: String!, $name: String!, $ref: String!) {
  repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { oid } } }
}"""


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def changes(paths):
    """Files under paths that differ from HEAD (staged or not, new included), as GraphQL file changes."""
    additions, deletions = [], []
    out = git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", *paths)
    for entry in filter(None, out.split("\0")):
        status, path = entry[:2], entry[3:]
        if "D" in status:
            deletions.append({"path": path})
        else:
            with open(path, "rb") as f:
                additions.append({"path": path, "contents": base64.b64encode(f.read()).decode()})
    return {"additions": additions, "deletions": deletions}


def graphql(token, query, variables):
    request = urllib.request.Request(
        API,
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": f"bearer {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        body = json.load(response)
    if body.get("errors"):
        raise RuntimeError("; ".join(e.get("message", str(e)) for e in body["errors"]))
    return body["data"]


def branch_head(token, repo, branch):
    owner, name = repo.split("/", 1)
    ref = graphql(token, HEAD, {"owner": owner, "name": name, "ref": f"refs/heads/{branch}"})["repository"]["ref"]
    if ref is None:
        raise RuntimeError(f"branch {branch} not found in {repo}")
    return ref["target"]["oid"]


def build_input(repo, branch, message, file_changes, head):
    headline, _, body = message.partition("\n")
    msg = {"headline": headline}
    if body.strip():
        msg["body"] = body.strip()
    return {
        "branch": {"repositoryNameWithOwner": repo, "branchName": branch},
        "message": msg,
        "fileChanges": file_changes,
        "expectedHeadOid": head,
    }


def run(args):
    file_changes = changes(args.paths)
    count = len(file_changes["additions"]) + len(file_changes["deletions"])
    if count == 0:
        print("Nothing changed.")
        return 0
    for f in file_changes["additions"]:
        print(f"  write  {f['path']}")
    for f in file_changes["deletions"]:
        print(f"  delete {f['path']}")
    if args.dry_run:
        payload = build_input(args.repo, args.branch, args.message, file_changes, git("rev-parse", "HEAD").strip())
        size = len(json.dumps(payload))
        print(f"dry run: would commit {count} file(s) to {args.repo}@{args.branch} ({size} bytes of payload)")
        return 0

    token = os.environ.get("GH_TOKEN")
    if not token:
        print("GH_TOKEN is not set", file=sys.stderr)
        return 2
    # The local HEAD first; when the branch moved meanwhile, its new head (the files are whole, so nothing is lost).
    head = git("rev-parse", "HEAD").strip()
    for attempt in range(1, ATTEMPTS + 1):
        try:
            data = graphql(token, COMMIT, {"input": build_input(args.repo, args.branch, args.message, file_changes, head)})
            commit = data["createCommitOnBranch"]["commit"]
            print(f"committed {commit['oid']} {commit['url']}")
            return 0
        except (RuntimeError, urllib.error.URLError) as err:
            print(f"attempt {attempt} failed: {err}", file=sys.stderr)
            if attempt == ATTEMPTS:
                break
            head = branch_head(token, args.repo, args.branch)
    return 1


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("paths", nargs="+", help="files or folders to commit")
    parser.add_argument("--branch", required=True)
    parser.add_argument("--message", required=True, help="first line is the headline, the rest the body")
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY"), help="owner/name (default: $GITHUB_REPOSITORY)")
    parser.add_argument("--dry-run", action="store_true", help="list the changes, send nothing")
    args = parser.parse_args()
    if not args.repo:
        parser.error("--repo is required outside GitHub Actions")
    sys.exit(run(args))


if __name__ == "__main__":
    main()
