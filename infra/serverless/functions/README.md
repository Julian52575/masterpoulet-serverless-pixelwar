# Functions: the serverless backend

Deploys everything `app/functions/INFRASTRUCTURE.md` lists: the 9 Cloud Functions (zipped from `app/functions/bot/<name>` plus the shared package, staged by `stage_function.py`, which needs `python3` on the machine running Terraform), Pub/Sub topics, DLQs and push subscriptions, the scheduler, the snapshot bucket and its notification, Firestore (TTL, rules), Firebase web app, secrets, service accounts, IAM and the API Gateway.

```bash
terraform init -reconfigure -backend-config=backends/dev.hcl
terraform plan -var-file=dev.tfvars
```

Before the first apply:
- Set the two environment-specific values as GitHub **variables** on the `dev` and `prod` environments (they are public, not secrets): `DISCORD_CLIENT_ID`, and optionally `APP_URL` (a custom domain; by default `https://<project_id>.web.app`). CI passes them as `TF_VAR_*`.
  ```bash
  gh variable set DISCORD_CLIENT_ID --env dev --body <application id>
  ```
  Locally, export the same `TF_VAR_*` names (see `.env.example`).
- Set the five secret values as GitHub **secrets** on the `dev` and `prod` environments: `DISCORD_PUBLIC_KEY`, `DISCORD_OAUTH_CLIENT_SECRET`, `DISCORD_SNAPSHOT_WEBHOOK`, `DISCORD_BOT_TOKEN`, `DISCORD_ALERT_WEBHOOK` (the channel that receives the monitoring alerts). CI passes them as `TF_VAR_*` and Terraform writes them to Secret Manager as write-only versions, so they never enter the state or the plan. Locally, export the same `TF_VAR_*` names (see `.env.example`).
- To change a secret value, update it, then bump `secrets_version` (Terraform cannot detect a change to a write-only value). The deployer service account needs `roles/secretmanager.admin` (or `secretVersionAdder`) on the project.
- `OAUTH_REDIRECT_URI` is derived by Terraform from the gateway host (`https://<gateway_host>/api/auth/callback`); the gateway addresses the functions by their predictable Cloud Run URLs, so one apply is enough. Add that URL in the Discord portal after the apply.
- Then follow section 11 of `app/functions/INFRASTRUCTURE.md` (Discord portal).

Also the project's monitoring: log-based metrics, saved queries, dashboards and alerts, the GKE cluster's included (see [docs/Monitoring.md](../../../docs/Monitoring.md)).

Not managed here: the old `discord-command` / `pixel-events` resources, which must be deleted by hand.

## Architecture

Request and event flow:

```mermaid
flowchart LR
  Discord((Discord))
  Browser((Web SPA))
  Sched["Cloud Scheduler<br/>every 5 min"]

  subgraph GW["API Gateway 'pixelwar' (SA api-gateway)"]
    R1["POST /interactions"]
    R2["GET /api/auth/login, /callback"]
    R3["POST /api/pixels, GET /api/quota"]
  end

  subgraph HTTP["HTTP functions (Gen2, nodejs22)"]
    DP[discord-proxy]
    WA[web-auth]
    WP[web-proxy]
  end

  subgraph PS["Pub/Sub (each topic has a -dlq, 5 attempts)"]
    T1([draw-pixel])
    T2([commands])
    T3([snapshot-requested])
    T4([snapshot-created])
  end

  subgraph Workers["Push-triggered functions (OIDC via pubsub-push SA)"]
    DRW[draw-pixel]
    ADM["admin-cmd<br/>type=admin.*"]
    GC["get-canvas<br/>type=get"]
    SW[snapshot-worker]
    SN[snapshot-notifier]
  end

  subgraph Data
    FS[("Firestore (default)<br/>pixels index tile+x<br/>TTL: ratelimit, processed")]
    GCS[("Bucket: snapshots")]
    SM[["Secret Manager<br/>discord-public-key, oauth secret,<br/>snapshot webhook, bot token"]]
  end

  Discord --> R1 --> DP
  Browser --> R2 --> WA
  Browser --> R3 --> WP

  DP --> T1 & T2 & T3
  WP --> T1
  Sched --> T3
  T1 --> DRW
  T2 --> ADM & GC
  T3 --> SW
  GCS -- "OBJECT_FINALIZE snapshots/" --> T4 --> SN

  DRW & ADM -- rw --> FS
  WP & GC & SW -- read --> FS
  SW -- write --> GCS
  GC & SN -- read --> GCS
  SN -- "webhook + signed URL" --> Discord
  WA -- OAuth --> Discord
  SM -.-> DP & WA & SN
```

Build, Firebase, observability and IAM:

```mermaid
flowchart TB
  subgraph Build["Source packaging"]
    Stage["stage_function.py<br/>bot/&lt;fn&gt; + shared/"] --> Zip[".build/&lt;fn&gt;.zip"] --> Src[("Bucket: functions-src<br/>&lt;fn&gt;/&lt;md5&gt;.zip")]
    Src --> CB[Cloud Build] --> AR[("Artifact Registry gcf-artifacts")]
  end
  subgraph Firebase
    FP[Firebase project] --> WebApp["Firebase web app<br/>→ api key / app id outputs"]
    Rules["Firestore rules ruleset + release<br/>app/functions/firestore/firestore.rules"]
  end
  subgraph Obs["Observability (logging.tf, metrics.tf, dashboards.tf, alerts.tf, cluster.tf)"]
    Logs["Function logs<br/>'trace record' entries"] --> Sink[Log sink] --> LB[("Log bucket pixelwar-traces<br/>7 days, analytics")]
    Logs -. excluded from .-> Default[(_Default bucket)]
    Logs --> Metric["Metric pixelwar/request_failures<br/>labels: service, reason"]
    LB -.-> Saved["Shared saved queries<br/>Logs Explorer filters, Log Analytics SQL"]
    Logs --> LBM["Log-based metrics pixelwar/*"] --> Dash["Dashboards (modules/dashboard)"]
    LBM --> Alerts["Alert policies"] --> Chan["Channel: Pub/Sub topic alerts"] --> AN["alert-notifier"] --> DiscordAlerts((Discord alert channel))
  end
  IAM["One SA per function, least privilege:<br/>datastore viewer/user, topic publisher,<br/>bucket roles, secret accessor,<br/>logWriter + tracesWriter for all"]
```
