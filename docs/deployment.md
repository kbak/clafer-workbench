# Deployment, Configuration, Compatibility Routing and Rollback

Clafer Workbench packages the shared IDE, Configurator and Optimization web service over the pinned Clafer **0.7.0** compiler and solver toolchain (`src/toolchain/contract.ts`).

## 1. Service configuration

The Node 24 server (`server/main.ts`) verifies the pinned external toolchain checkout and reported `--version` strings before binding its HTTP listener. Configuration is validated at startup by `server/config.ts`:

| Environment variable | Default | Allowed range / format | Purpose |
|---|---|---|---|
| `CLAFER_TOOLCHAIN_ROOT` | *(required)* | Absolute path outside checkout | Prepared, clean checkout of the pinned 0.7.0 toolchain |
| `WORKBENCH_HOST` | `127.0.0.1` | Hostname or IP (`127.0.0.1`, `0.0.0.0`, `::1`, `::`) | Network interface to bind; loopback by default |
| `WORKBENCH_PORT` | `4173` | Integer `0`–`65535` | HTTP listen port |
| `WORKBENCH_BASE_PATH` | `""` | Clean path prefix (e.g. `/clafer`) | Optional mount prefix injected into `<meta name="workbench-base">`, asset URLs, example URLs and API paths |
| `WORKBENCH_ALLOWED_ORIGINS` | `""` | Comma-separated bare `http(s)://host[:port]` origins | External reverse-proxy origins permitted in `Host` and `Origin` checks (leave empty for strict loopback-only operation) |
| `WORKBENCH_ALLOWED_MODEL_URLS` | `""` | Comma-separated `http(s)://host[:port][/prefix]` URL prefixes | Optional external `?claferFileURL=` / Open URL and captured remote/relative import prefix allowlist across Compile, Run and model-only loading (enabling co-deployed private/LAN ClaferWiki handoffs with per-hop redirect validation while rejecting unlisted URLs; leave empty for default public-only fetching) |
| `WORKBENCH_MAX_CONCURRENT_JOBS` | `4` | Integer `1`–`64` | Maximum concurrent finite compile/load/render/solve jobs |
| `WORKBENCH_MAX_ACTIVE_SESSIONS` | `8` | Integer `1`–`128` | Maximum live persistent solver REPL sessions |
| `WORKBENCH_MAX_RETAINED_SESSIONS` | `16` | Integer `>= maxActive`, `<= 512` | Maximum retained session histories (active + closed) |
| `WORKBENCH_SESSION_LEASE_MS` | `900000` (15 min) | Integer `1000`–`86400000` | Disconnected lease timeout before stopping abandoned sessions |
| `WORKBENCH_HISTORY_BYTES` | `67108864` (64 MiB) | Integer `65536`–`536870912` | Per-session retained event history budget |

Invalid configuration fails fast at startup rather than silently falling back to insecure defaults.

## 2. Health and version reporting

Both endpoints accept `GET` and `HEAD` (returning `Cache-Control: no-store`):

- **`GET ${WORKBENCH_BASE_PATH}/api/health`** — returns `200 OK` with live service status, current `serviceId` epoch, active/retained solver session counts, configured session limits and active finite job counts.
- **`GET ${WORKBENCH_BASE_PATH}/api/version`** — returns `200 OK` with the workbench package version, active `basePath`, pinned toolchain repository/revision/language revision, and verified `--version` strings reported by the installed 0.7.0 compiler and solver JARs.

The browser header badge displays `0.7.0` and enriches its hover tooltip from `${basePath}/api/version` without shifting workspace geometry.

## 3. Reproducible container build

Build and run the multi-stage container (`Dockerfile`), which compiles the exact pinned 0.7.0 toolchain from `src/toolchain/contract.ts`, builds the browser bundle and native bridges, installs Graphviz and runs as a non-root user with an integrated `/api/health` check:

```bash
docker build -t clafer-workbench:0.7.0 .
docker run --rm -p 127.0.0.1:4173:4173 \
  -e WORKBENCH_BASE_PATH="" \
  -e WORKBENCH_ALLOWED_ORIGINS="https://clafer.example.org" \
  clafer-workbench:0.7.0
```

The toolchain stays root-owned and read-only to the runtime user. The image configures Git trust for that exact checkout so startup can verify its pinned revision and clean state without writing configuration at runtime.

Run `npm run test:container` to build and smoke-test the actual image with Docker. This requires Node 24 and Docker; the image builds its own toolchain and dependencies. The check starts the default entrypoint as its non-root user, then repeats under a read-only root filesystem with a writable temporary mount and a `/clafer` mount prefix. It verifies the image healthcheck, health/version endpoints, legacy pages/assets and native compilation plus Choco/Z3 solving. CI runs it as the separate **Container build and smoke** check; it is not part of `npm test`. To check an already-built image, use `npm run test:container -- clafer-workbench:0.7.0`.

### Security and execution isolation

- By default the server binds strictly to `127.0.0.1` and rejects foreign `Host` and `Origin` headers (`403`).
- Native Alloy/Choco/Z3 escape blocks (`[alloy| ... |]`, etc.) and external compiler passes are executable tool input; workspace path validation is not an untrusted-code sandbox.
- For shared or public deployments, run the container with non-root UID, read-only root filesystem (writable `/tmp` only), `--cap-drop=ALL`, CPU/memory/PID limits, outbound egress controls (restricting URL imports to public networks), and TLS termination plus authentication/rate limiting at the reverse proxy.
- The temporary mount must permit executable mappings for extracted native solver libraries. For example, use `--read-only --tmpfs /tmp:rw,exec,nosuid,size=256m`; a `noexec` temporary mount prevents Z3 from loading. Size the temporary mount and container limits for the intended workload.

## 4. Compatibility routing and legacy entry points

Clafer Workbench natively serves all legacy entry points, example catalogues and ClaferWiki handoff links under `/` or any configured `WORKBENCH_BASE_PATH`:

| Legacy entry route | Target mode | Notes |
|---|---|---|
| `/ClaferIDE`, `/ClaferIDE/`, `/ide`, `/ide/` | IDE | Supports `?claferFileURL=<url>` Wiki/bookmark handoffs |
| `/ClaferConfigurator`, `/ClaferConfigurator/`, `/config`, `/config/` | Configure | Supports `?claferFileURL=<url>` Wiki/bookmark handoffs |
| `/ClaferMooVisualizer`, `/ClaferMooVisualizer/`, `/moo`, `/moo/` | Optimize | Supports `?claferFileURL=<url>` Wiki/bookmark handoffs |
| `/Examples/<file>`, `/<tool>/Examples/<file>` | Bundled catalogue | Serves tool-specific `.cfr` models and inflated PT1 `.data` files |

### Reverse-proxy example (nginx)

```nginx
upstream clafer_workbench {
    server 127.0.0.1:4173;
}

# Keep legacy standalone upstreams defined for rapid rollback during staged rollout.
# upstream legacy_ide    { server 127.0.0.1:8094; }
# upstream legacy_config { server 127.0.0.1:8093; }
# upstream legacy_moo    { server 127.0.0.1:8092; }

server {
    listen 443 ssl http2;
    server_name clafer.example.org;

    # Preserve exact Host so WORKBENCH_ALLOWED_ORIGINS validates requests strictly.
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;           # Required for NDJSON streaming output
    proxy_read_timeout 3600s;      # Allow long-running solver operations

    location / {
        proxy_pass http://clafer_workbench;
    }
}
```

### Reverse-proxy example (Caddy)

```caddyfile
clafer.example.org {
    reverse_proxy 127.0.0.1:4173 {
        flush_interval -1
        header_up Host {http.request.host}
    }
}
```

When deploying under a sub-path (for example `/clafer`), set `WORKBENCH_BASE_PATH=/clafer` and `WORKBENCH_ALLOWED_ORIGINS=https://clafer.example.org`, and forward `/clafer/` to the workbench **without** stripping `/clafer` so generated URLs, `Copy URL` and `<meta name="workbench-base">` remain consistent.

## 5. Staged rollout validation and rollback path

### Pre-cutover validation

1. Verify `GET /api/health` returns `200 OK` (`status: "ok"`) and `GET /api/version` reports the expected `0.7.0` compiler/solver versions and pinned commit SHA.
2. Verify each legacy entry route (`/ClaferIDE/`, `/ClaferConfigurator/`, `/ClaferMooVisualizer/`, `/ide/`, `/config/`, `/moo/`) loads the expected tool with zero 404 assets.
3. Click an existing ClaferWiki **IDE**, **Configurator** and **MOO** handoff button (`?claferFileURL=...`) and verify the whole model opens in the intended tool without overwriting edited drafts.
4. Smoke-test one real workflow per mode: IDE static/temporal/assertion run, Configure batch + constraint export, and Optimize front + `pt10000.data` + `.data`/`.clafer-run.json` export.
5. Verify copied `//# OPTIONS --import=Examples/<file>` directives compile natively and `/Examples/...` URLs return `200 OK`.

### Rollback procedure

Because Clafer Workbench keeps legacy URLs unchanged and exports standard `.cfr`, `.constraints.cfr`, `.data` and `.zip` artifacts (never mutating ClaferWiki pages or legacy data stores), rolling back requires **only** switching reverse-proxy location blocks:

1. Point `/ClaferIDE/`, `/ClaferConfigurator/` and `/ClaferMooVisualizer/` (or `/ide/`, `/config/`, `/moo/`) back to the legacy standalone upstreams (`legacy_ide`, `legacy_config`, `legacy_moo`) and reload the reverse proxy (`nginx -s reload` or `caddy reload`).
2. Keep the workbench container running briefly or drain active sessions with `SIGTERM` (the server closes owned solver processes cleanly on shutdown).
3. Users with active browser tabs keep their authored `.cfr` source and can save/copy it locally or export `.data` / `.clafer-run.json`; refreshing connects cleanly to the restored upstream with no broken bookmarks or ClaferWiki links.
