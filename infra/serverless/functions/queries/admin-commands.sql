-- Admin commands of the last 7 days (/admin ... and /snapshot), one row per command, latest first.
-- discord-proxy logs the command and the caller; the outcome may come from admin-cmd or snapshot-notifier.
WITH lines AS (
  SELECT timestamp, JSON_VALUE(json_payload.request_id) AS request_id, json_payload, trace
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
),
admin AS (
  SELECT DISTINCT request_id
  FROM lines
  WHERE JSON_VALUE(json_payload.request.command) LIKE "admin%"
     OR JSON_VALUE(json_payload.request.command) = "snapshot"
)
SELECT
  request_id,
  MIN(timestamp) AS received_at,
  ANY_VALUE(JSON_VALUE(json_payload.request.command)) AS command,
  ANY_VALUE(JSON_VALUE(json_payload.request.user_id)) AS user_id,
  ANY_VALUE(JSON_VALUE(json_payload.request.username)) AS username,
  ANY_VALUE(SAFE.INT64(json_payload.response.status)) AS status,
  ARRAY_AGG(json_payload.outcome IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS outcome,
  ANY_VALUE(trace) AS trace
FROM lines JOIN admin USING (request_id)
GROUP BY request_id
ORDER BY received_at DESC
