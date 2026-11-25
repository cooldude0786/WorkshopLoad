# v0 Repository Refactor

This refactor changes repository layout only. App behavior, endpoints, CPU limit, database schema, load profiles, verdict logic, and recorded baseline numbers are unchanged.

## Files moved

| Before | After | Internal path changes |
|---|---|---|
| `Dockerfile` | `app/Dockerfile` | None; the build context is now `app/`. |
| `.dockerignore` | `app/.dockerignore` | None; it now applies to the `app/` build context. |
| `package.json` | `app/package.json` | None. |
| `src/` | `app/src/` | None. |
| `init.sql` | `init/init.sql` | None. |
| `loadtest.js` | `loadtest/loadtest.js` | None; constant k6 test is unchanged. |
| `run_loadtest.sh` | `loadtest/run_loadtest.sh` | Resolves the repository root, version Compose file, root `.env`, and root `artifacts/` from its new location. Uses explicit `workshop-<version>` project names. |
| `verify_v0_load.sh` | `loadtest/verify_v0_load.sh` | Resolves the repository root, uses `v0/docker-compose.yml` and root `.env`, and writes to root `artifacts/v0-load/`. Uses project `workshop-v0`. |
| `docker-compose.v0.yml` | `v0/docker-compose.yml` | Build context changed to `../app`; init SQL mount changed to `../init/init.sql`. Service definitions, environment, CPU limit, memory limit, healthcheck, volume, and ports are otherwise unchanged. |

## Other changes

- Added `monitoring/README.md` with the required placeholder only.
- Rewrote the top-level `README.md` as the layout overview and linked `README_v0_load.md`.
- Updated `README_v0_load.md` commands for the new `loadtest/` and `v0/` locations.
- Kept `.env`, `baseline.md`, `README_v0_load.md`, and existing `artifacts/` runs at the repository root.
- Removed the temporary root `docker-compose.visual.yml`; it is not part of the target structure.
- No `v1/`, `v2/`, or `v3/` folders were created.
