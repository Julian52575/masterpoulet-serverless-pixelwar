-- Every line of one request, in order: replace <request id>.
SELECT timestamp, severity, JSON_VALUE(json_payload.service) AS service, json_payload
FROM `${view}`
WHERE JSON_VALUE(json_payload.request_id) = "<request id>"
ORDER BY timestamp
