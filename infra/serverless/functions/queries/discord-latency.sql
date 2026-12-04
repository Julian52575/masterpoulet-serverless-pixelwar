-- Discord commands of the last day, slowest first: where the time went before Discord's 3 s deadline.
-- The interaction id is a snowflake holding when Discord created it, so to_proxy_ms covers the
-- API Gateway and any cold start. Clocks differ by a few ms. reply_ms stops before the trace flush,
-- which runs before the answer is sent: a total near 3 s can still have missed it.
WITH proxy AS (
  SELECT
    JSON_VALUE(json_payload.request_id) AS request_id,
    JSON_VALUE(json_payload.request.command) AS command,
    JSON_VALUE(json_payload.request.username) AS username,
    SAFE.INT64(json_payload.response.status) AS status,
    TIMESTAMP_MILLIS((SAFE_CAST(JSON_VALUE(json_payload.request_id) AS INT64) >> 22) + 1420070400000) AS created_at,
    TIMESTAMP(JSON_VALUE(json_payload.request.received_at)) AS received_at,
    TIMESTAMP(JSON_VALUE(json_payload.response.sent_at)) AS sent_at,
    trace
  FROM `${view}`
  WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
    AND JSON_VALUE(json_payload.service) = "discord-proxy"
)
SELECT
  request_id,
  received_at,
  command,
  username,
  status,
  TIMESTAMP_DIFF(received_at, created_at, MILLISECOND) AS to_proxy_ms,
  TIMESTAMP_DIFF(sent_at, received_at, MILLISECOND) AS reply_ms,
  TIMESTAMP_DIFF(sent_at, created_at, MILLISECOND) AS total_ms,
  TIMESTAMP_DIFF(sent_at, created_at, MILLISECOND) >= 3000 AS missed_deadline,
  trace
FROM proxy
ORDER BY total_ms DESC
