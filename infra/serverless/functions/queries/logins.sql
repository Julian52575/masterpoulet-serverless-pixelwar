-- Website logins (the OAuth callback of web-auth) per day over the last 7 days, by result.
SELECT
  DATE(timestamp) AS day,
  JSON_VALUE(json_payload.outcome.ok) = "true" AS ok,
  JSON_VALUE(json_payload.outcome.reason) AS reason,
  COUNT(*) AS logins,
  COUNT(DISTINCT JSON_VALUE(json_payload.request.user_id)) AS users
FROM `${view}`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  AND JSON_VALUE(json_payload.service) = "web-auth"
GROUP BY day, ok, reason
ORDER BY day DESC, logins DESC
