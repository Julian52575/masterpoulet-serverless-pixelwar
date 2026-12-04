-- Draws refused over the last 7 days because the user hit the rate limit or drawing was paused, per user and day:
-- who the limit actually stops, to tune /admin ratelimit.
WITH requests AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    MIN(timestamp) AS first_seen,
    ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
    ANY_VALUE(JSON_VALUE(json_payload.request.user_id)) AS user_id,
    ANY_VALUE(JSON_VALUE(json_payload.request.username)) AS username,
    ARRAY_AGG(JSON_VALUE(json_payload.outcome.reason) IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS reason
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  GROUP BY request_id
)
SELECT
  DATE(first_seen) AS day,
  user_id,
  ANY_VALUE(username) AS username,
  COUNTIF(reason = "rate_limited") AS rate_limited,
  COUNTIF(reason = "paused") AS paused,
  STRING_AGG(DISTINCT source, ", ") AS sources,
  MAX(first_seen) AS last_refused
FROM requests
WHERE reason IN ("rate_limited", "paused")
GROUP BY day, user_id
ORDER BY day DESC, rate_limited DESC
