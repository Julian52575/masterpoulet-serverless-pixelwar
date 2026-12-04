# Monitoring

Everything here is Terraform, applied identically to **dev** and **prod**: dashboards, log-based metrics, saved queries and alerts live in `infra/serverless/functions` (the root CI deploys), the cluster settings in `infra/gke`, and ARC's metrics in `infra/runners`. The checklist of issue #25 maps to it as follows.

| Checklist item | Where | How to verify |
|---|---|---|
| Cluster dashboard: nodes, pods, CPU/RAM, runner activity, autoscaling | Dashboard **Pixelwar: GKE cluster and runners** | Run the **Runner load** workflow; jobs wait, runners and nodes go up, then back down when idle |
| App dashboard: invocations, errors, latency, queue depth/age, DLQ | Dashboard **Pixelwar: app overview** (+ Discord bot, website, snapshots and Pub/Sub, Cloud Run resources) | Run `app/functions/load-test/burst.js`; instances rise, Pub/Sub buffers then drains |
| Structured logs with a correlation id across services | `@pixelwar/shared/logger` (JSON with `correlation_id`, `trace_id`, `user_id`, `function`, `command`); saved query **Pixelwar: lines carrying a correlation id** | Send one `/draw` or web draw, add `jsonPayload.correlation_id="<id>"`: discord-proxy or web-proxy, then draw-pixel |
| Traces for the end-to-end path | OpenTelemetry → Cloud Trace (`@pixelwar/shared/tracing`), `roles/telemetry.tracesWriter` on every function | Trace Explorer, or the trace link on any log line |
| A resource alert and an application alert, routed to a real channel | `alerts.tf`, `cluster.tf` → Discord alert channel | See [Testing an alert](#testing-an-alert) |
| Load generation | `app/functions/load-test/burst.js` (app), `.github/workflows/runner-load.yml` (runners) | See [Demonstrating scaling](#demonstrating-scaling) |

## Dashboards

Under *Monitoring → Dashboards*, all named `Pixelwar: …`. They are built by the [dashboard module](../infra/modules/dashboard/README.md).

| Dashboard | Shows |
|---|---|
| app overview | requests, failures, 5xx and errors in the last hour; requests by source; failures by reason; latency p95, 5xx and active instances per function; Pub/Sub backlog and dead-letter queues; processing latency (push to ack); concurrency; throttled (429) requests; Firestore and bucket errors; error logs |
| Discord bot | commands by name; outcomes per worker; discord-proxy latency p50/p95/p99 against the 3 s deadline; cold start times; worker time per command; answers Discord refused; Pub/Sub redeliveries |
| website | draws by web-proxy's decision; login steps; answers by status; latency; time to apply a web draw; failures |
| snapshots and Pub/Sub | snapshots by result, their duration; messages waiting and oldest message per subscription; push results; dead-lettered messages; canvas render time; bucket size |
| Cloud Run resources | CPU, memory, billable time, concurrency, instances, start-up time; Firestore operations; log volume |
| GKE cluster and runners | node count and autoscaler decisions; CPU and memory per node; pods by phase; runner jobs (assigned, running, waiting), runners (desired, busy, idle), jobs started and completed, time a job waits; autoscaler and ARC logs |

Counts come from log-based metrics (`logging.googleapis.com/user/pixelwar/*`, `metrics.tf`): they start when the metric is created and never cover older logs. Runner and pod charts need Managed Prometheus (enabled in `infra/gke/cluster.tf`) and ARC's metrics (`infra/runners/metrics.tf`).

## Alerts

Every policy carries a severity, a runbook in its documentation and the links to look at, closes itself 30 minutes after the condition clears, and treats missing data as "no problem" (low traffic never opens an incident).

| Policy | Kind | Fires when |
|---|---|---|
| messages in a dead-letter queue | application | any `-dlq-sub` holds a message |
| Pub/Sub messages waiting over 10 minutes | application | a subscription's oldest message is older than 10 min for 5 min |
| requests failing on our side or Discord's | application | more than 3 `internal_error` / `discord_error` outcomes in 5 min |
| functions answering 5xx | application | more than 5 in 5 min |
| discord-proxy close to Discord's 3 s deadline | application | p99 latency above 2.5 s over 5 min |
| Discord refused our answers | application | any reply Discord refused |
| no snapshot taken for 30 minutes | application | snapshot-worker logged no result for 30 min |
| function crashed or misconfigured | application | a log line `invalid configuration` or `unhandled … error` |
| runner jobs waiting over 15 minutes | application | ARC has assigned jobs no runner picked up |
| function memory / CPU above 90 % | resource | p99 above 90 % for 10 / 15 min |
| node CPU / memory above 90 % | resource | a GKE node above 90 % of allocatable |
| pods pending over 15 minutes | resource | kube-state-metrics shows Pending pods |
| pods waiting, node pool at its maximum | resource | the cluster autoscaler could not add a node |

**Routing.** Cloud Monitoring cannot post to a Discord webhook directly (its payload is not Discord's), so the notification channel *Pixelwar Discord alerts* publishes each incident to the `alerts` topic, and the `alert-notifier` function posts it as an embed: red when firing, orange for warnings, green when resolved, with the runbook and a link to the incident. The webhook is the secret `discord-alert-webhook` (GitHub secret `DISCORD_ALERT_WEBHOOK` per environment). If Discord refuses the message 5 times it lands in `alerts-dlq-sub`.

### Testing an alert

- **Channel:** *Monitoring → Alerting → Edit notification channels → Pixelwar Discord alerts → Send test notification*. A "Firing" embed should arrive in the channel.
- **Application alert:** publish a message no worker accepts, `gcloud pubsub topics publish draw-pixel --message='{"type":"nope"}'`. draw-pixel rejects it 5 times, it reaches `draw-pixel-dlq-sub`, and *messages in a dead-letter queue* fires within a few minutes. Clear it with `gcloud pubsub subscriptions pull draw-pixel-dlq-sub --auto-ack`; the incident then resolves in Discord.
- **Resource alert:** run the **Runner load** workflow with more jobs than the nodes can hold (e.g. 20 jobs for 15 minutes): *pods pending over 15 minutes* fires, or *node CPU above 90 %*.

## Saved queries

Under **Saved** in Logs Explorer and Log Analytics, all named `Pixelwar…` (`logging.tf`, SQL in `infra/serverless/functions/queries/`).

- **Logs Explorer, every function** (default scope): errors; 5xx answers; HTTP requests slower than 1 s; instance starts; Pub/Sub redeliveries; startup configuration problems; lines carrying a correlation id; web draws; web logins; web-proxy and web-auth problems; snapshot pipeline; Cloud Scheduler runs; API Gateway requests; failed builds; deployments and configuration changes (audit logs).
- **Logs Explorer, Discord bot:** instance starts; discord-proxy requests with latency; warnings and errors; answers Discord refused; commands received and published; interactions refused before reading (signature).
- **Logs Explorer, trace records** (scope: *Log view → pixelwar-traces/_AllLogs*): all records; failed requests.
- **Log Analytics** (trace records, 7 days): requests of the last day; 20 latest requests step by step; admin commands; failures by service and reason; Discord response times against the deadline; end-to-end time per request; p50/p95/p99 per hour; unfinished requests (lost between services); retries; traffic per hour; daily summary; most active users; rate-limited and paused draws per user; web logins per day; snapshots.

## Demonstrating scaling

1. **App:** raise the quota of the test users (`/admin ratelimit`), then `node app/functions/load-test/burst.js --url https://<gateway>/api --requests 2000 --concurrency 50` (see its README). On **app overview**: active instances of web-proxy and draw-pixel rise, *messages waiting* on `draw-pixel` grows then drains, latency and errors stay flat.
2. **Runners:** *Actions → Runner load → Run workflow* (environment, jobs, minutes); it can be started once it is on `main`. On **GKE cluster and runners**: *jobs waiting* rises, runners go up to the scale set's `maxRunners`, the autoscaler adds a node when the pods no longer fit, and removes it about 10 minutes after the jobs end. On dev (3 December 2026), 4 jobs of 3 minutes queued 2 runners; the second stayed Pending until the autoscaler added a node (1 → 2) about 3 minutes later.

## Deploying

1. `infra/bootstrap` (by hand, once per environment): grants the deployer `roles/monitoring.dashboardEditor`, `alertPolicyEditor` and `notificationChannelEditor`.
2. GitHub secret `DISCORD_ALERT_WEBHOOK` on the `dev` and `prod` environments (`python3 scripts/gh_secrets.py`).
3. `infra/serverless/functions` (CI: *Terraform Deploy*): metrics, queries, dashboards, alerts, the alert channel and `alert-notifier`.
4. `infra/gke` then `infra/runners` (CI: *Terraform Deploy Runner*, which runs them in that order): Managed Prometheus, kube-state-metrics and workload logs, then ARC's metrics and their PodMonitorings (their CRD exists only once managed collection is on).
