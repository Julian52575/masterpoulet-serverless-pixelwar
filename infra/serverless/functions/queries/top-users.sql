-- The 50 most active users of the last 7 days, Discord and website together, with how often they were refused.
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
  user_id,
  ANY_VALUE(username) AS username,
  COUNT(*) AS requests,
  COUNTIF(source = "discord") AS from_discord,
  COUNTIF(source = "web") AS from_web,
  COUNTIF(reason = "rate_limited") AS rate_limited,
  COUNTIF(reason = "unauthorized") AS unauthorized,
  COUNTIF(reason IS NOT NULL) AS failed,
  MAX(first_seen) AS last_seen
FROM requests
WHERE user_id IS NOT NULL AND user_id != "scheduler"
GROUP BY user_id
ORDER BY requests DESC
LIMIT 50
