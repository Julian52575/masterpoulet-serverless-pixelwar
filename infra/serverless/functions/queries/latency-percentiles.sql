-- End-to-end time percentiles per hour, source and action over the last 7 days. Chart it: x = hour, y = p95_ms.
WITH requests AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
    ANY_VALUE(COALESCE(JSON_VALUE(json_payload.request.command), JSON_VALUE(json_payload.request.route))) AS action,
    MIN(TIMESTAMP(JSON_VALUE(json_payload.request.received_at))) AS received_at,
    MAX(TIMESTAMP(JSON_VALUE(json_payload.outcome.completed_at))) AS completed_at
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  GROUP BY request_id
),
durations AS (
  SELECT TIMESTAMP_TRUNC(received_at, HOUR) AS hour, source, action, TIMESTAMP_DIFF(completed_at, received_at, MILLISECOND) AS ms
  FROM requests
  WHERE received_at IS NOT NULL AND completed_at IS NOT NULL
)
SELECT
  hour,
  source,
  action,
  COUNT(*) AS requests,
  APPROX_QUANTILES(ms, 100)[OFFSET(50)] AS p50_ms,
  APPROX_QUANTILES(ms, 100)[OFFSET(95)] AS p95_ms,
  APPROX_QUANTILES(ms, 100)[OFFSET(99)] AS p99_ms,
  MAX(ms) AS max_ms
FROM durations
GROUP BY hour, source, action
ORDER BY hour DESC, requests DESC
