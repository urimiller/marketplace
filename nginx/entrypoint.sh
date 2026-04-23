#!/bin/sh
# Nginx entrypoint: writes the correct config (HTTP-only or HTTPS),
# starts nginx, then watches a shared reload-trigger file so the app
# container can signal a config reload after certbot succeeds.

set -e

LETSENCRYPT=/etc/letsencrypt
RELOAD=/nginx-reload/trigger
CONF=/etc/nginx/conf.d/default.conf

write_config() {
    local domain=""
    [ -f "$LETSENCRYPT/.domain" ] && domain=$(cat "$LETSENCRYPT/.domain")

    if [ -n "$domain" ] && [ -f "$LETSENCRYPT/live/$domain/fullchain.pem" ]; then
        # HTTPS mode: redirect port 80 → 443
        echo "[nginx] HTTPS mode → $domain"
        sed "s|{{DOMAIN}}|$domain|g; s|{{LE}}|$LETSENCRYPT|g" \
            /nginx-config/https.conf.tpl > "$CONF"
    else
        # HTTP-only mode until first cert is issued
        echo "[nginx] HTTP-only mode (no cert yet)"
        cp /nginx-config/http.conf "$CONF"
    fi
}

write_config

# Start nginx in the background so we can run the reload loop
nginx -g "daemon off;" &
NGINX_PID=$!

# Wake up every 15 s; if the app wrote a trigger file, reload nginx
while kill -0 "$NGINX_PID" 2>/dev/null; do
    sleep 15
    if [ -f "$RELOAD" ]; then
        rm -f "$RELOAD"
        write_config
        nginx -s reload
        echo "[nginx] Reloaded after cert update"
    fi
done
