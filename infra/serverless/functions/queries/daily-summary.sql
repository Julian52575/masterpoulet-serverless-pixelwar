-- One row per day and source over the last 7 days: requests, distinct users, failures and the failure rate.
WITH requests AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    MIN(timestamp) AS first_seen,
    ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
    ANY_VALUE(JSON_VALUE(json_payload.request.user_id)) AS user_id,
    ARRAY_AGG(JSON_VALUE(json_payload.outcome.ok) IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS ok
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  GROUP BY request_id
)
SELECT
  DATE(first_seen) AS day,
  source,
  COUNT(*) AS requests,
  COUNT(DISTINCT user_id) AS users,
  COUNTIF(ok = "false") AS failed,
  ROUND(SAFE_DIVIDE(COUNTIF(ok = "false"), COUNT(*)) * 100, 1) AS failed_percent,
  COUNTIF(ok IS NULL) AS unfinished
FROM requests
WHERE source IS NOT NULL
GROUP BY day, source
ORDER BY day DESC, requests DESC
