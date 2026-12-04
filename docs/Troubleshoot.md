# Troubleshoot

Known incidents with their cause and fix. Rules for adding entries are in [CONTRIBUTOR.md](../CONTRIBUTOR.md#troubleshooting).

## Missing router and NAT in dev

**Error:** `masterpoulet-dev-vpc-router` and `masterpoulet-dev-vpc-nat` are gone from GCP. `check.py --env dev` reports both as `missing_in_cloud`, and `gcloud compute routers list --project=masterpoulet-dev` returns `[]`. The GCP audit log shows `delete` calls on the router by `terraform-deployer`.

**Occurrences:** 2026-10-23, 15:51 Paris time (13:51 UTC).

**Cause:** the Terraform Deploy workflow applied an older Terraform configuration. A push to the `terraform-deployment-test` branch (commit `e23d1d5`, run [39964607195](https://github.com/Julian52575/serverless-pixelwar/actions/runs/39964607195)) triggered a deploy. That branch didn't contain `router.tf` and `nat.tf` (added in `3c3948f`). Terraform found both resources in the shared state but not in the config, and `terraform apply -auto-approve` destroyed them. The same run also applied to prod.

**Solution:**

1. Redeploy the newest configuration: run Terraform Deploy on the branch or tag that contains `router.tf` and `nat.tf`, in `plan` mode first, then `apply`.
2. Confirm with `python3 infra/foundation/scripts/check.py --env dev` (and `--env prod`).

**Prevention:** the deploy workflow now fails an apply whose plan deletes or replaces resources, unless the run's `allow_destroy` input is ticked. Before ticking it, check the "Resources to delete or replace" list in the job summary.

## ARC scale set label rejected by actionlint

**Error:** actionlint reports `label "masterpoulet-dev-gke" is unknown`, even
though the ARC smoke test succeeds on GKE.

**Occurrence:** 2026-10-30, integration of `feat/serverless-deployment` into
`feat/terraform-c04-gke`.

**Cause:** custom runner scale set names are not built-in GitHub-hosted labels.

**Solution:** list the exact scale set name in `self-hosted-runner.labels` in
`.github/actionlint.yaml`. Keep `runs-on: masterpoulet-dev-gke` in the workflow.
Do not suppress the label check or replace it with a GitHub-hosted runner.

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

## Stale Terraform lock from a cancelled CI run

**Error:** the CI job `terraform (infra/serverless/functions, dev)` fails on every run with `Error acquiring the state lock` and `Error 412: At least one of the pre-conditions you specified did not hold`. The lock info shows `Operation: OperationTypePlan` and a GitHub-hosted runner (`runner@runnervm…`) as `Who`, although no workflow is running.

**Occurrence:** 2026-11-28, lock `1795872009120873` on `gs://masterpoulet_bucket/functions/dev/default.tflock`, created 13:20:08 UTC by `runnervm3lb7s`.

**Cause:** `ci.yml` cancels a pull request's running CI when a newer commit is pushed (`cancel-in-progress`). A push at 13:20:10 cancelled run [46148964168](https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/46148964168) two seconds after its `terraform plan` took the lock. The runner was stopped before Terraform could release it, and every later plan waited 60 s, then failed.

**Solution:**

1. Check that no workflow is running (`gh run list`), and that the lock's `Created` time matches a cancelled run.
2. Unlock, using the ID from the error message: `terraform -chdir=infra/serverless/functions init -backend-config=backends/dev.hcl`, then `terraform force-unlock <ID>`. Discard the `.terraform.lock.hcl` changes `init` makes locally.
3. Re-run the failed job.

**Prevention:** the CI plans now run with `-lock=false`: a pull request plan never writes state, so it needs no lock and cannot leave one. Deploys (`terraform-root.yml`) still lock, because they apply.

## Website quota differs from Discord

**Error:** after `/admin ratelimit <user> 2000` (then `4000`) in Discord, which answered that the user "can now draw 4000 pixels per minute", the website and `GET /api/quota` on dev still show a limit of 20 for that user.

**Occurrence:** 2026-12-04, on dev.

**Cause:** two different Discord applications. The slash commands were answered by `rulian-test-pixelwar`, while the dev website logs in with `Pixelwar-Masterpoulet-dev` (the `DISCORD_CLIENT_ID` of the `dev` GitHub environment). The first one's *Interactions Endpoint URL* points at `pixelwar-d9xkdrxi.ew.gateway.dev`, the gateway of the `rulian-test` project: a separate deployment of 17 November, which stored the limit in its own Firestore (5 pixels, `limits/<user> = 4000`). The same split explains why Discord's `/snapshot` showed only the few pixels drawn from Discord, while the website and dev's scheduled snapshots showed dev's 5099. Dev never saw the command: its API Gateway logged no `/interactions` request at all in 30 days (only `/api/*` from the website), and its Firestore had no `limits` document, so the website correctly shows the default of 20. Pointing `rulian-test-pixelwar` at dev would not work either: discord-proxy only accepts interactions signed for the public key in the `discord-public-key` secret, which is the dev application's.

**Solution:**

1. Use the environment's own application for commands: invite `Pixelwar-Masterpoulet-dev`'s bot to the server and register its commands with its id and bot token (`register-commands.js`, [README 1.7](../README.md#17-finish-in-the-discord-portal)).
2. Check its *Developer Portal → General Information → Interactions Endpoint URL* is `https://<gateway_host>/interactions` (`terraform output gateway_host` in `infra/serverless/functions`).
3. Check that interactions reach the environment: the saved query **Pixelwar Discord: interactions reaching discord-proxy, with latency** returns rows after a command.
4. Run `/admin ratelimit` again from that application's commands. The website follows it without a reload (it listens to `limits/<user id>`).

## Discord commands fail when the bot was idle

**Error:** after a quiet period, the first slash command shows *The application did not respond*; the same command run again works.

**Occurrence:** 2026-12-04, on the `rulian-test` deployment (same code path as dev).

**Cause:** Discord abandons an interaction that gets no answer within 3 s. A cold `discord-proxy` (new instance, Node.js start, secret and clients loaded) answered in 2.7 to 3.4 s, a warm one in 0.15 to 0.8 s (Cloud Run request logs: each slow request follows a *Starting new instance* line).

**Solution:** `discord-proxy` keeps one instance warm (`min_instances = 1` in `infra/serverless/functions/functions.tf`). Check on the **Discord bot** dashboard (*discord-proxy latency against the 3 s deadline*, *cold start times*); the alert *discord-proxy close to Discord's 3 s deadline* fires if p99 goes above 2.5 s again.
