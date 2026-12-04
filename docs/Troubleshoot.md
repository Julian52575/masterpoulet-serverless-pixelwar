# Troubleshoot

Known incidents with their cause and fix. Rules for adding entries are in [CONTRIBUTOR.md](../CONTRIBUTOR.md#troubleshooting).

## Missing router and NAT in dev

**Error:** `masterpoulet-dev-vpc-router` and `masterpoulet-dev-vpc-nat` are gone from GCP. `check.py --env dev` reports both as `missing_in_cloud`, and `gcloud compute routers list --project=masterpoulet-dev` returns `[]`. The GCP audit log shows `delete` calls on the router by `terraform-deployer`.

**Occurrences:** 2026-10-23, 15:51 Paris time (13:51 UTC).

On 2026-11-20, the node-pool audit found the same missing Router/NAT symptom
in PROD; DEV was present and its foundation plan had no changes. The PROD
foundation plan proposes two creations, with the existing VPC/subnet and
secondary ranges preserved. The deletion cause for this occurrence was not
established. No apply was performed; restore the reviewed foundation plan only
after approval and verify GitHub/GHCR egress before testing private PROD runners.

**Cause:** the Terraform Deploy workflow applied an older Terraform configuration. A push to the `terraform-deployment-test` branch (commit `e23d1d5`, run [39964607195](https://github.com/Julian52575/serverless-pixelwar/actions/runs/39964607195)) triggered a deploy. That branch didn't contain `router.tf` and `nat.tf` (added in `3c3948f`). Terraform found both resources in the shared state but not in the config, and `terraform apply -auto-approve` destroyed them. The same run also applied to prod.

**Solution:**

1. Redeploy the newest configuration: run Terraform Deploy on the branch or tag that contains `router.tf` and `nat.tf`, in `plan` mode first, then `apply`.
2. Confirm with `python3 infra/foundation/scripts/check.py --env dev` (and `--env prod`).

**Prevention:** the deploy workflow now fails an apply whose plan deletes or replaces resources, unless the run's `allow_destroy` input is ticked. Before ticking it, check the "Resources to delete or replace" list in the job summary.

**Related occurrence, 2026-12-04:** the node-pool branch's first plan would
delete `helm_release.arc_metrics`, disable deployed observability and revert
the frontend runner disk fix. Same underlying risk: the shared state was newer
than main and the optimization branch. The team's `ci/gke-deploy` branch had
already deployed those resources. Preserve the existing metrics address/chart,
ARC endpoints, monitoring/logging and runner storage 2Gi/6Gi, then replan.
The corrected DEV plans have no deletions. The three new observability pods
also invalidate the old e2-small budget: the user approved e2-medium; measured
ARC CPU peaks support 25m requests with existing limits retained. Validate real
capacity before reducing workers to zero; see the
[dated audit](../infra/gke/VALIDATION-2026-12-04.md) and
[migration](../infra/gke/MIGRATION.md).

**Distinct PROD state on 2026-12-04:** successful inventories and audit logs show
that the cluster and VPC were deleted earlier that day. Foundation/GKE/runners
states are empty, foundation proposes five creations, and complete GKE/runners
plans fail because dependencies are absent. This is no longer the November
Router/NAT-only incident or a stale kubeconfig. Stop the migration and coordinate
a separate reconstruction decision. Do not invent data sources, restore an old
state, reapply bootstrap/WIF or use a November plan. No apply or destroy was run
for this diagnosis.

## ARC scale set label rejected by actionlint

The 2026-11-20 audit found deployed scale sets named masterpoulet-dev-gke and
masterpoulet-prod-gke, while the smoke test still requested the historical
masterpoulet-gke-runners label. The manual smoke test now selects the existing
DEV/PROD labels; Terraform preserves the deployed Helm release names.

**Error:** actionlint reports `label "masterpoulet-gke-runners" is unknown`, even
though the ARC smoke test succeeds on GKE.

**Occurrence:** 2026-10-30, integration of `feat/serverless-deployment` into
`feat/terraform-c04-gke`.

**Cause:** custom runner scale set names are not built-in GitHub-hosted labels.

**Solution:** list the exact scale set name in `self-hosted-runner.labels` in
`.github/actionlint.yaml`. Keep `runs-on: masterpoulet-gke-runners` in the workflow.
Do not suppress the label check or replace it with a GitHub-hosted runner.

## Stale GKE kubeconfig reports releases missing

**Error:** kubectl returns NotFound and a Helm Terraform plan proposes creating
releases that are visible on the current cluster through a fresh kubeconfig.

**Occurrence:** 2026-11-20, read-only GKE node-pool audit.

**Cause:** the old local kubeconfig referenced an obsolete cluster endpoint.
The Helm provider explicitly sets config_path, so KUBECONFIG alone did not
select the fresh file.

**Solution:** refresh credentials with the explicit project, zone, cluster and
--dns-endpoint. Pass an alternate file through kubeconfig_path as well. Replan;
do not apply a false recreation plan. Fresh DEV/PROD plans updated both existing
releases in place, without replacement.

## Concurrent Helm plans fail to rename a cached chart on Windows

**Error:** a Terraform Helm plan reports Error locating chart and Access is
denied while renaming gha-runner-scale-set-controller-0.15.0.tgz in the shared
temporary Helm repository cache.

**Occurrence:** 2026-11-20, concurrent DEV/PROD e2-small planning.

**Cause:** both Helm providers downloaded the same chart into the same Windows
cache concurrently. The affected plan was incomplete and was not used.

**Solution:** rerun with a distinct HELM_REPOSITORY_CACHE per environment, or
serialize the plans. The isolated DEV plan then completed with one DNS data
adoption, two Helm updates and no destruction. Do not change chart versions,
credentials or infrastructure to fix this local cache collision.

## Prisma.sql missing after a fresh npm install

**Error:** backend worker tests fail with `Prisma.sql is not a function`.

**Occurrence:** 2026-10-30 on Windows after `npm ci`.

**Cause:** npm reported skipped install scripts, so the generated Prisma Client
was missing. This did not come from the merge's application code.

**Solution:** run `npm exec -- prisma generate` in `backend/`, then rerun the
tests. Generation needs no migration or database connection. All 52 backend
tests passed after generation; no application source was changed.

## Frontend tests blocked by the local sandbox

**Error:** Vite cannot load its config because a child process fails with
`spawn EPERM`; Python tests may also fail to access temporary directories.

**Occurrence:** 2026-10-30 on Windows during integration checks.

**Cause:** local sandbox process or filesystem restrictions.

**Solution:** rerun only the affected local checks with the required execution
permission. Do not change application code, disable TLS or weaken CI. The 23
frontend tests, production build and 30 Python inspector tests then passed.

## Dependency audit blocked by deepmerge in Jest

**Error:** the backend audit reports five low-severity package entries, reaching
the repository CI threshold of five moderate/low entries. The frontend has zero.

**Occurrence:** 2026-10-30 during the serverless/GKE integration.

**Cause:** [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4)
affects `deepmerge@4.3.1` and propagates through `jest-config`, `@jest/core`,
`jest-cli` and `jest`. Both branch tips already use `deepmerge@4.3.1` and
`jest@30.5.2`; the merge did not introduce those versions. The advisory lists
no patched version at the time of this check.

**Handling (unresolved):** stop before publication and have the dependency
remediation reviewed. npm proposes a major Jest downgrade among its fixes;
do not run a forced audit fix, lower the CI threshold or suppress the advisory
as part of conflict resolution. Keep the passing unit tests and audit failure
as separate results.

## C04 rebase after the C02 and serverless merges

**Error:** PR #12 contained duplicated C02 history, an unsigned ARC commit
(`554dc7c`), and a serverless merge followed by its revert.

**Occurrence:** 2026-11-11, rebasing `feat/terraform-c04-gke` on `origin/main`.

**Cause:** C02 commits had been copied between branches before C02 and serverless
were merged into main. Replaying the whole history would repeat that work and
could undo current workflows and hooks.

**Solution:** fetch first and back up both the remote and local branch tips,
including a verified Git bundle. Use merge-base, first-parent history and patch
comparisons to identify the six C04 commits. Replay them individually on main,
preserving the original empty CI trigger commit. Sign each with the existing
SSH signing key and retain the sign-offs and original authors. Resolve README
conflicts by retaining the C04 guide, the reviewer's `prod` corrections, and
main's read-only Python inspector. Restore the ARC actionlint label and combine
both troubleshooting histories. Verify all PR signatures and compare the final
Terraform, GKE and ARC files against the backup before a push with an explicit
force-with-lease expectation. Never apply or destroy infrastructure for a rebase.
