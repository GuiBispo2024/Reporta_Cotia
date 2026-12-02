#!/usr/bin/env bash
set -euo pipefail
cd "${REPORTA_APP_ROOT:-/home/site/wwwroot}"
exec node scripts/webjob.js notifications-worker
