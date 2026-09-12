# Local RC2 candidate — 2026-09-12

Based on 405de4b, version 0.3.8-dev.2. All DSH dependency declarations and the isolated install cohort use exact 0.1.5-rc.2. The former host-webserver peer is replaced by the public dsh-web service used by this plugin. The Codex plugin manifest uses the same version as npm.

Package transactions validate the exact RC2 CLI before creating management state. This remains a profile-owned maintenance operation; no shared distribution is swapped.

Validation: typecheck and build passed; Vitest 11 files / 24 tests passed, including rejection of RC1 before any Home state is created; pnpm peer check reports no issues. Tests use disposable fixture directories. This is local candidate evidence, not a claim of upstream RC2 support or Launcher UI E2E.
