variable "name" {
  description = "Dashboard title."
  type        = string
}

variable "rows" {
  description = <<-EOT
    Rows from top to bottom: { height, widgets }. A row's widgets share the 48 columns equally. A widget is one of:
      { kind = "xy", title, y, plot?, thresholds?, sets = [{ filter, aligner, reducer, by?, period?, legend? } or { promql, legend? }] }
      { kind = "score", title, filter, aligner, reducer, period?, thresholds? } or { kind = "score", title, promql, thresholds? }
      { kind = "logs", title, filter, views? }
      { kind = "text", title, content }
    thresholds = [{ value, color, label? }]: a scorecard turns color (YELLOW or RED) above the value; a chart draws a
    line at the value with its label (the API refuses color and direction on charts).
  EOT
  type        = any
}

variable "logs_resource" {
  description = "Default scope of the logs panels, e.g. projects/<number>."
  type        = string
}
