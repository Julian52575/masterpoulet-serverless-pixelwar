-- Requests a worker handled more than once over the last 7 days: Pub/Sub delivered them again after a failure
-- or a timeout. Five attempts send the message to the topic's -dlq.
SELECT
  JSON_VALUE(json_payload.request_id) AS request_id,
  JSON_VALUE(json_payload.service) AS service,
  COUNT(*) AS attempts,
  MIN(timestamp) AS first_attempt,
  MAX(timestamp) AS last_attempt,
  ARRAY_AGG(IFNULL(JSON_VALUE(json_payload.outcome.reason), "ok") ORDER BY timestamp) AS outcomes,
  ANY_VALUE(trace) AS trace
FROM `${view}`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  AND json_payload.outcome IS NOT NULL
GROUP BY request_id, service
HAVING COUNT(*) > 1
ORDER BY last_attempt DESC
