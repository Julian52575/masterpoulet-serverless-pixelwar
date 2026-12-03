-- Requests of the last 7 days received over 15 minutes ago that no service ended: every request should end
-- with an outcome, so these were lost between services (look in the Pub/Sub -dlq subscriptions) or crashed a worker.
WITH requests AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    MIN(timestamp) AS first_seen,
    ANY_VALUE(JSON_VALUE(json_payload.source)) AS source,
    ANY_VALUE(COALESCE(JSON_VALUE(json_payload.request.command), JSON_VALUE(json_payload.request.route))) AS action,
    ANY_VALUE(JSON_VALUE(json_payload.request.user_id)) AS user_id,
    ANY_VALUE(SAFE.INT64(json_payload.response.status)) AS status,
    ANY_VALUE(JSON_VALUE(json_payload.event.type)) AS event_type,
    STRING_AGG(DISTINCT JSON_VALUE(json_payload.service), ", ") AS services,
    COUNTIF(json_payload.request IS NOT NULL) AS request_parts,
    COUNTIF(json_payload.outcome IS NOT NULL) AS outcomes,
    ANY_VALUE(trace) AS trace
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  GROUP BY request_id
)
SELECT * EXCEPT (request_parts, outcomes)
FROM requests
WHERE request_parts > 0
  AND outcomes = 0
  AND first_seen < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 15 MINUTE)
ORDER BY first_seen DESC
