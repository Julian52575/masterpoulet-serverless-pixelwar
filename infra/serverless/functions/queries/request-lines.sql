-- Every line of one request, in order: replace <request id>, e.g. with one from "requests of the last day".
SELECT timestamp, severity, JSON_VALUE(json_payload.service) AS service, json_payload
FROM `${view}`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  AND JSON_VALUE(json_payload.request_id) = "<request id>"
ORDER BY timestamp
