# Dashboard module

Builds one Cloud Monitoring dashboard from short widget specs (see `rows` in `variables.tf`), laid out in rows over 48 columns. Used by `serverless/functions/dashboards.tf` and `gke/monitoring.tf`, so the same dashboards land in every environment that applies those roots.

Widgets are charts (`xy`), scorecards (`score`), logs panels (`logs`) and text (`text`). A chart or scorecard reads a Monitoring filter with its aggregation, or a PromQL query (`promql`) for Managed Prometheus metrics.

The generated JSON leaves out empty and zero fields, because the Monitoring API drops them from its answer and Terraform would otherwise report a change on every plan.
