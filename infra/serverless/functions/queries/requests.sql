-- One row per request of the last day, latest first. After a retry the latest outcome wins.
SELECT
  JSON_VALUE(json_payload.request_id) AS request_id,
  MIN(timestamp) AS first_seen,
  ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
  ANY_VALUE(JSON_VALUE(json_payload.request.user_id)) AS user_id,
  ANY_VALUE(JSON_VALUE(json_payload.request.route)) AS route,
  ANY_VALUE(JSON_VALUE(json_payload.request.command)) AS command,
  ANY_VALUE(SAFE.INT64(json_payload.response.status)) AS status,
  ARRAY_AGG(json_payload.outcome IGNORE NULLS ORDER BY timestamp DESC LIMIT 1)[SAFE_OFFSET(0)] AS outcome,
  ANY_VALUE(trace) AS trace
FROM `${view}`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
GROUP BY request_id
ORDER BY first_seen DESC
