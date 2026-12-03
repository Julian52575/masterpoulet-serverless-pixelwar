-- Snapshots of the last day, scheduled (every 5 minutes) and /snapshot, latest first: how long each took to be
-- posted and which service ended it (snapshot-worker when skipped or failed, else snapshot-notifier).
WITH lines AS (
  SELECT timestamp, JSON_VALUE(json_payload.request_id) AS request_id, JSON_VALUE(json_payload.service) AS service, json_payload, trace
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
),
snapshot AS (
  SELECT DISTINCT request_id
  FROM lines
  WHERE STARTS_WITH(request_id, "scheduled-") OR JSON_VALUE(json_payload.request.command) = "snapshot"
)
SELECT
  request_id,
  MIN(timestamp) AS first_seen,
  ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
  ANY_VALUE(JSON_VALUE(json_payload.request.username)) AS requested_by,
  TIMESTAMP_DIFF(
    MAX(TIMESTAMP(JSON_VALUE(json_payload.outcome.completed_at))),
    MIN(TIMESTAMP(JSON_VALUE(json_payload.request.received_at))),
    MILLISECOND
  ) AS total_ms,
  ARRAY_AGG(IF(json_payload.outcome IS NULL, NULL, service) IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS ended_by,
  ARRAY_AGG(json_payload.outcome IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS outcome,
  ANY_VALUE(trace) AS trace
FROM lines JOIN snapshot USING (request_id)
GROUP BY request_id
ORDER BY first_seen DESC
