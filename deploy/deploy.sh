#!/usr/bin/env bash
set -Eeuo pipefail

release="${1:?Release ID is required}"
[[ "$release" =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ ]] || {
  echo "Invalid release ID"
  exit 1
}

cd "$HOME/nis"

exec 9>.deploy.lock
flock -n 9 || {
  echo "Another deployment is running"
  exit 1
}

package="$PWD/releases/$release"
required_package=(
  back.jar frontend/index.html
  compose.yaml nginx.conf
  compose.ml.yaml compose.backend-ml.yaml compose.https.yaml Caddyfile
)
for file in "${required_package[@]}"; do
  test -s "$package/$file" || { echo "Missing release file: $file"; exit 1; }
done

test -f .env || { echo "Missing .env"; exit 1; }
test -s ml-service/model.joblib || { echo "Missing persistent ML model"; exit 1; }

if [[ ! -f .release.env ]]; then
  printf 'RELEASE_ID=initial\n' > .release.env
fi

managed=(
  compose.yaml nginx.conf .release.env
  compose.ml.yaml compose.backend-ml.yaml compose.https.yaml Caddyfile
)
backup="$package/previous"
mkdir -p "$backup"
for file in "${managed[@]}"; do
  test -f "$file" || { echo "Missing server config: $file"; exit 1; }
  cp "$file" "$backup/$file"
done

dc() {
  sudo -n docker compose \
    --project-name nis \
    --env-file .env \
    --env-file .release.env \
    -f compose.yaml \
    -f compose.ml.yaml \
    -f compose.backend-ml.yaml \
    -f compose.https.yaml "$@"
}

rollback() {
  trap - ERR
  set +e
  echo "Deployment failed. Restoring previous application."
  for file in "${managed[@]}"; do
    cp "$backup/$file" "$file"
  done
  dc config --quiet
  dc up -d --no-deps ml https
  dc up -d --no-deps --force-recreate backend nginx
  dc exec -T https caddy reload --config /etc/caddy/Caddyfile
  dc ps
  echo "Previous configuration restored. Check application availability."
  exit 1
}

trap rollback ERR

for file in compose.yaml nginx.conf compose.ml.yaml compose.backend-ml.yaml compose.https.yaml Caddyfile; do
  cp "$package/$file" "$file"
done
printf 'RELEASE_ID=%s\n' "$release" > .release.env

dc config --quiet

# Keep persistent ML model and Caddy certificate volumes intact.
# Python source/model updates are managed separately from this app release.
dc up -d --no-deps ml https
dc exec -T https caddy validate --config /etc/caddy/Caddyfile
dc exec -T https caddy reload --config /etc/caddy/Caddyfile

dc up -d --no-deps --force-recreate backend nginx
dc exec -T nginx nginx -t

https_domain="nis.84-201-148-125.sslip.io"
healthy=false
for attempt in $(seq 1 30); do
  if dc exec -T nginx \
      wget -q -T 3 -O - http://backend:8080/actuator/health \
      > "$package/health.json" 2>/dev/null \
    && grep -Eq '"status"[[:space:]]*:[[:space:]]*"UP"' \
      "$package/health.json" \
    && curl -fsS --max-time 5 \
      --resolve "$https_domain:443:127.0.0.1" \
      "https://$https_domain/" > /dev/null \
    && curl -fsS --max-time 5 \
      --resolve "$https_domain:443:127.0.0.1" \
      "https://$https_domain/release.txt" \
      > "$package/served-release.txt" \
    && grep -Fxq "$release" "$package/served-release.txt"; then
    healthy=true
    break
  fi
  sleep 3
done

if [[ "$healthy" != true ]]; then
  echo "Application did not pass HTTPS release health checks."
  dc logs --tail 60 backend nginx https ml || true
  false
fi

trap - ERR
echo "Deployment successful: $release"
dc ps
