-- End-to-end time of each request of the last day, slowest first: from the entry service receiving it
-- to the outcome of the service that ended it, Pub/Sub hops included. Requests still unfinished have no total_ms.
WITH lines AS (
  SELECT
    timestamp,
    JSON_VALUE(json_payload.request_id) AS request_id,
    JSON_VALUE(json_payload.service) AS service,
    JSON_VALUE(json_payload.source) AS source,
    COALESCE(JSON_VALUE(json_payload.request.command), JSON_VALUE(json_payload.request.route)) AS action,
    TIMESTAMP(JSON_VALUE(json_payload.request.received_at)) AS received_at,
    TIMESTAMP(JSON_VALUE(json_payload.outcome.completed_at)) AS completed_at,
    json_payload.outcome AS outcome,
    trace
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
),
requests AS (
  SELECT
    request_id,
    ANY_VALUE(source) AS source,
    ANY_VALUE(action) AS action,
    MIN(received_at) AS received_at,
    MAX(completed_at) AS completed_at,
    ARRAY_AGG(IF(outcome IS NULL, NULL, service) IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS ended_by,
    ARRAY_AGG(outcome IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS outcome,
    ANY_VALUE(trace) AS trace
  FROM lines
  GROUP BY request_id
)
SELECT
  request_id, source, action, received_at,
  TIMESTAMP_DIFF(completed_at, received_at, MILLISECOND) AS total_ms,
  ended_by, outcome, trace
FROM requests
WHERE received_at IS NOT NULL
ORDER BY total_ms DESC NULLS LAST
