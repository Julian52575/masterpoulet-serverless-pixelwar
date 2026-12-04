-- Requests per hour over the last 7 days, by source and action, with their failures. Chart it: x = hour, y = requests.
WITH requests AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    MIN(timestamp) AS first_seen,
    ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
    ANY_VALUE(COALESCE(JSON_VALUE(json_payload.request.command), JSON_VALUE(json_payload.request.route))) AS action,
    ARRAY_AGG(JSON_VALUE(json_payload.outcome.ok) IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS ok
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  GROUP BY request_id
)
SELECT
  TIMESTAMP_TRUNC(first_seen, HOUR) AS hour,
  source,
  action,
  COUNT(*) AS requests,
  COUNTIF(ok = "false") AS failed
FROM requests
WHERE source IS NOT NULL
GROUP BY hour, source, action
ORDER BY hour DESC, requests DESC
