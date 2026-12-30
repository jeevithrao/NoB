#!/usr/bin/env bash
# Run only against disposable local CI databases, never a real service.
set -euo pipefail
mode=${1:-}
[[ $mode == prototype || $mode == live ]] || { echo 'Usage: ci-browser.sh prototype|live' >&2; exit 2; }
cd "$(dirname "$0")/.."
mkdir -p ci-logs
pids=()
cleanup() { for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done; }
trap cleanup EXIT
assert_port_free() {
  python - "$1" <<'PORT_CHECK'
import socket, sys
port = int(sys.argv[1])
for host in ('127.0.0.1', '::1'):
    try:
        with socket.create_connection((host, port), timeout=.4):
            raise SystemExit(f'Refusing to use occupied port {port} ({host})')
    except OSError:
        pass
PORT_CHECK
}
assert_port_free 5173
wait_http() {
  for ((i=0;i<60;i++)); do
    kill -0 "$2" 2>/dev/null || { echo "Service process exited: $1" >&2; return 1; }
    if curl -fsS --max-time 2 "$1" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "Service unavailable: $1" >&2; return 1
}
if [[ $mode == live ]]; then
  [[ ${ENVIRONMENT:-} == development && ${DATABASE_URL_SYNC:-} == postgresql://nob_ci:nob_ci_only@localhost:5432/nob_ci && ${DATABASE_URL:-} == postgresql+asyncpg://nob_ci:nob_ci_only@localhost:5432/nob_ci && ${MOCK_PAYMENTS:-} == true && ${EXPOSE_DEV_OTP:-} == true ]] || { echo 'Refusing non-CI backend settings' >&2; exit 2; }
  assert_port_free 8000
  (cd backend && PYTHONPATH=. python scripts/seed_ui_catalogue_fixture.py)
  (cd backend && exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8000) >ci-logs/live-api.log 2>&1 &
  pids+=("$!")
  wait_http http://localhost:8000/health "${pids[-1]}"
  export NOB_TEST_API=http://localhost:8000
else
  unset NOB_TEST_API
fi
# Run Vite directly to ensure the PID belongs to the server, not an npm wrapper.
(cd frontend && exec node node_modules/vite/bin/vite.js preview --host localhost --port 5173 --strictPort) >"ci-logs/$mode-web.log" 2>&1 &
pids+=("$!")
wait_http http://localhost:5173/ "${pids[-1]}"
export NOB_URL=http://localhost:5173
if [[ $mode == prototype ]]; then
  python frontend/e2e/splash_animation.py
fi
python frontend/e2e/ux_polish.py | tee "ci-logs/$mode-regression.log"

if [[ $mode == live ]]; then
  assert_port_free 4174
  (cd admin && exec python -m http.server 4174 --bind 127.0.0.1) >ci-logs/admin-web.log 2>&1 &
  pids+=("$!")
  wait_http http://localhost:4174/ "${pids[-1]}"
  export NOB_ADMIN_URL=http://localhost:4174
  python admin/tests/live_test.py | tee ci-logs/admin-live.log
  python frontend/e2e/saved_route.py | tee ci-logs/saved-route-live.log
fi
