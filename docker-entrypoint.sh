#!/bin/sh
# Generates the server's secrets on first start and keeps them in the /data
# volume, so `docker compose up` needs no setup. A value set in the
# environment (for example in .env) always wins over a generated one.
set -eu

SECRETS=/data/secrets.env
if [ ! -f "$SECRETS" ]; then
  umask 077
  gen() { node -e 'process.stdout.write(require("crypto").randomBytes(48).toString("base64url"))'; }
  {
    echo "SESSION_SECRET=$(gen)"
    echo "JWT_SECRET=$(gen)"
    echo "ENCRYPTION_KEY=$(gen)"
    echo "STREAM_TOKEN_SECRET=$(gen)"
  } > "$SECRETS"
  echo "[entrypoint] generated secrets in $SECRETS"
fi

while IFS='=' read -r name value; do
  eval "current=\${$name:-}"
  [ -n "$current" ] || export "$name=$value"
done < "$SECRETS"

exec "$@"
