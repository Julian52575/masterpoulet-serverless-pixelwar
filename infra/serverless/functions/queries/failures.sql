-- Failed requests of the last 7 days by service and reason, most frequent first.
SELECT
  JSON_VALUE(json_payload.service) AS service,
  JSON_VALUE(json_payload.outcome.reason) AS reason,
  COUNT(DISTINCT JSON_VALUE(json_payload.request_id)) AS requests,
  MAX(timestamp) AS last_seen
FROM `${view}`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  AND JSON_VALUE(json_payload.outcome.ok) = "false"
GROUP BY service, reason
ORDER BY requests DESC
