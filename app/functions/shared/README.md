# @pixelwar/shared

Code every Pixelwar function uses, kept in one place instead of one copy per function.

| Module | Use |
| --- | --- |
| `@pixelwar/shared/tracing` | OpenTelemetry setup, spans, W3C trace context for Pub/Sub, trace fields for the logs (see [bot/README.md](../bot/README.md#tracing)) |
| `@pixelwar/shared/logger` | `createLogger(defaultService)`: JSON log lines for Cloud Logging, with the trace fields. Each function's `logger.js` names its service |
| `@pixelwar/shared/trace-record` | `createTraceRecorder({ service })`: logs a service's part of a request as one structured `trace record` line, joined to the other services' lines on `request_id` (see [bot/README.md](../bot/README.md#trace-records)) |
| `@pixelwar/shared/testing` | `InMemorySpanExporter`, `SpanKind`, `SpanStatusCode`, so function tests need no OpenTelemetry dependency; `isolateFromCloud()`, called before a test requires `index.js`: it turns off `BYPASS_DISCORD` and points the Google clients at an unreachable host, so a test never reaches GCP whatever the shell exports |

## How functions get it

Each function declares `"@pixelwar/shared": "file:../../shared"` and has an `.npmrc` with `install-links=true`: npm installs the package as a copy, and its dependencies are locked in the function's own `package-lock.json`.

Because it is a copy, a change here does not reach the functions by itself: `npm install` keeps the installed copy as long as the version number is the same. **After changing this package, run `python3 app/functions/sync_shared.py`** (or `... sync_shared.py draw-pixel` for one function, `--dry-run` to preview). It removes each function's copy and runs `npm install`, which copies the package again and updates the function's lockfile if the package's dependencies changed; commit those lockfiles. CI and the image builds use `npm ci`, which always installs fresh. The local stack is the exception: it keeps each function's `node_modules` in a named volume that `docker compose up --build` never refreshes, so after a change run `docker compose down`, remove the `<project>_<function>-modules` volumes (`docker volume ls`), then start it again.

## Deployment

Cloud Build only sees one function's zip, where `../../shared` does not exist. Terraform runs `infra/serverless/functions/stage_function.py` for each function: it copies the function and this package (the files listed in `package.json`) to `.build/functions/<name>/`, and rewrites the dependency to `file:shared`. The local images (`Dockerfile`, `Dev.Dockerfile`) are built from `app/functions` for the same reason.

## Tests

`npm test` here. Add a module to `files` and `exports` in `package.json`, or it is not shipped.
