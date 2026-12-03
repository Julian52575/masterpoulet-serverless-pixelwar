-- Every line of the 20 latest requests, grouped by request and in order.
-- To follow one request, uncomment the request_id line and put its id (e.g. from "requests of the last day").
WITH lines AS (
  SELECT timestamp, severity, JSON_VALUE(json_payload.request_id) AS request_id, JSON_VALUE(json_payload.service) AS service, json_payload
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
    -- AND JSON_VALUE(json_payload.request_id) = "<request id>"
),
latest AS (
  SELECT request_id, MIN(timestamp) AS first_seen
  FROM lines
  GROUP BY request_id
  ORDER BY first_seen DESC
  LIMIT 20
)
SELECT lines.*
FROM lines JOIN latest USING (request_id)
ORDER BY latest.first_seen DESC, lines.timestamp
