# The API leaves out empty and zero fields when it answers: so does the JSON sent, or every plan would show a diff.
# Conditionals need branches of one type, hence each widget kind encoded to a string, every attribute read through try().
locals {
  # A PromQL query, or a Monitoring filter with its aggregation.
  query = {
    for i, row in var.rows : i => [
      for w in row.widgets : [
        for s in concat(try(w.sets, []), w.kind == "score" ? [w] : []) : merge(
          { for k, v in { prometheusQuery = try(s.promql, "") } : k => v if v != "" },
          {
            for k, v in {
              timeSeriesFilter = {
                filter = try(s.filter, "")
                aggregation = merge(
                  { alignmentPeriod = try(s.period, "60s"), perSeriesAligner = try(s.aligner, ""), crossSeriesReducer = try(s.reducer, "") },
                  { for k, v in { groupByFields = try(s.by, []) } : k => v if length(v) > 0 },
                )
              }
            } : k => v if try(s.promql, "") == ""
          },
        )
      ]
    ]
  }

  widget_json = [
    for i, row in var.rows : [
      for j, w in row.widgets : (
        w.kind == "xy" ? jsonencode({
          title = w.title
          xyChart = merge(
            {
              yAxis = { label = try(w.y, "y"), scale = "LINEAR" }
              dataSets = [
                for n, s in try(w.sets, []) : merge(
                  {
                    plotType           = try(w.plot, "LINE")
                    targetAxis         = "Y1"
                    minAlignmentPeriod = try(s.period, "60s")
                    timeSeriesQuery    = local.query[i][j][n]
                  },
                  { for k, v in { legendTemplate = try(s.legend, "") } : k => v if v != "" },
                )
              ]
            },
            {
              for k, v in {
                thresholds = [
                  for t in try(w.thresholds, []) :
                  merge({ value = t.value, targetAxis = "Y1" }, { for k, v in { label = try(t.label, "") } : k => v if v != "" })
                ]
              } : k => v if length(v) > 0
            },
          )
          }) : w.kind == "score" ? jsonencode({
          title = w.title
          scorecard = merge(
            { sparkChartView = { sparkChartType = "SPARK_LINE" }, timeSeriesQuery = local.query[i][j][0] },
            {
              for k, v in {
                thresholds = [for t in try(w.thresholds, []) : { value = t.value, color = t.color, direction = "ABOVE" }]
              } : k => v if length(v) > 0
            },
          )
          }) : w.kind == "logs" ? jsonencode({
          title     = w.title
          logsPanel = { filter = try(w.filter, ""), resourceNames = try(w.views, [var.logs_resource]) }
        }) : jsonencode({ title = w.title, text = { content = try(w.content, ""), format = "MARKDOWN" } })
      )
    ]
  ]
}

resource "google_monitoring_dashboard" "this" {
  dashboard_json = jsonencode({
    displayName = var.name
    mosaicLayout = {
      columns = 48
      tiles = flatten([
        for i, row in var.rows : [
          for j, json in local.widget_json[i] : merge(
            { width = floor(48 / length(row.widgets)), height = row.height, widget = jsondecode(json) },
            {
              for k, v in {
                xPos = j * floor(48 / length(row.widgets))
                yPos = sum(concat([0], [for r in slice(var.rows, 0, i) : r.height]))
              } : k => v if v > 0
            },
          )
        ]
      ])
    }
  })
}

output "id" {
  description = "Dashboard resource name."
  value       = google_monitoring_dashboard.this.id
}
