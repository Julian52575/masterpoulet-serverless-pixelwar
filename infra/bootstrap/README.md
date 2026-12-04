# bootstrap

Creates what the pipeline needs before it can run: the APIs for IAM, the
Terraform state bucket, the deployer service account, and the Workload Identity
Federation pool and provider that let GitHub Actions impersonate it without a
key file.

**Manual only.** No workflow applies or plans this stack, and it has no remote
backend, so CI does not pick it up. The pipeline cannot create the identity it
logs in with, and it must not be able to change its own permissions.

## What it deploys

```mermaid
flowchart TB
  GH["GitHub Actions OIDC<br/>token.actions.githubusercontent.com"]
  subgraph GCP["GCP project"]
    APIs["APIs: iam, iamcredentials, sts,<br/>cloudresourcemanager, serviceusage, storage"]
    Pool[Workload Identity Pool 'GitHub Actions']
    Prov["OIDC provider<br/>condition: repository (+ environment)"]
    SA[deployer service account]
    Roles["~21 project roles<br/>network, container, functions, run, pubsub,<br/>firestore, firebase, secrets, apigateway,<br/>scheduler, storage, IAM, logging.configWriter"]
    Custom["Custom role pixelwarSavedQueryWriter<br/>shared Cloud Logging saved queries"]
    State[("GCS state bucket<br/>versioned, public access blocked")]
    Budget["Monthly budget alert<br/>(billing account, optional)"]
  end
  GH --> Prov --> Pool
  Pool -- "workloadIdentityUser<br/>(principalSet by repo)" --> SA
  SA --> Roles & Custom
  SA -- "reads/writes tfstate" --> State
  Out[["Outputs → gh variables<br/>WIF_PROVIDER, DEPLOYER_SA, state_bucket"]]
  SA -.-> Out
```

## Apply (once per project)

```bash
gcloud auth application-default login      # an owner of the project
cd infra/bootstrap
cp default.tfvars myenv.tfvars             # set project_id, github_repository, state_bucket_name
terraform init
terraform apply -var-file=myenv.tfvars
terraform output -raw github_variable_commands | sh   # sets WIF_PROVIDER and DEPLOYER_SA
```

Then put `state_bucket` in the `bucket` line of the other stacks'
`backends/<env>.hcl` (`scripts/create_tfbackends.py` writes them).

State is a local `terraform.tfstate` here (gitignored). Keep it: it is the only
record needed to destroy the stack.

## Project that already has some of this

`apply` fails with `409 ... already exists` when the bucket, deployer or WIF pool
was created by hand. Adopt them first, then apply (it updates them in place):

```bash
terraform init
python3 import_existing.py myenv.tfvars
terraform plan -var-file=myenv.tfvars     # review the in-place changes
terraform apply -var-file=myenv.tfvars
```

Still `409 already exists` after the import? The resource was probably deleted
less than 30 days ago: Google keeps the id reserved, and it cannot be imported.
Check with `gcloud iam workload-identity-pools describe <pool> --location=global`
(`state: DELETED`) and `gcloud iam service-accounts list --show-deleted`. Either
undelete it (`gcloud iam workload-identity-pools undelete <pool> --location=global`,
`gcloud iam service-accounts undelete <numeric id>`), or set new `pool_id`,
`provider_id` and `deployer_account_id` in your tfvars. The `github_variable_commands`
output then gives the new `WIF_PROVIDER` and `DEPLOYER_SA`.

## What it grants

GitHub identities whose `repository` claim equals `github_repository` can
impersonate `terraform-deployer`. By default that is any branch, tag or environment;
set `github_environment = "prod"` to also require that GitHub environment (the
OIDC `environment` claim), so only jobs gated by it can reach this project.
An adopted state bucket keeps its hand-set lifecycle and encryption rules
(`ignore_changes`). The deployer
holds the project roles listed in `main.tf` (`deployer_roles`), enough for the
network, GKE, runners and functions stacks. It is broad on purpose: it manages
IAM bindings. Trim the list if you deploy fewer stacks.

## Budget alert

Set `budget_amount` (a whole amount in the billing account's currency, `200` on
dev) and apply: it enables the Budget API and creates a monthly budget on the
project. Billing account admins get an email when actual spend passes 50 %, 90 %
and 100 % of it, and when the month's forecast reaches 100 %. Credits are
excluded, so on free credits it still tracks what the project burns. It only
alerts: nothing is stopped or capped.

It lives here, not in a stack CI applies, because budgets belong to the billing
account: whoever applies needs `roles/billing.costsManager` (or admin) on it, which
the deployer must not have. Leave `budget_amount` unset to skip it.

## Destroy

Last, after functions, runners, gke and foundation:

```bash
terraform destroy -var-file=myenv.tfvars
```

- Run it locally: the deployer being destroyed cannot run its own destroy.
- `state_bucket_force_destroy` defaults to `false`: destroy fails on a bucket that
  still holds state, which protects it. For a fully disposable project, set it to
  `true` and apply first, then destroy (the bucket and its state are deleted).
- Google keeps a deleted pool and provider for 30 days and reserves their ids.
  To recreate right away, use new `pool_id` and `provider_id` values, or
  undelete the old ones.
