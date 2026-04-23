FROM node:22-slim

# Install Python venv tooling, then create an isolated venv for certbot
# so it doesn't conflict with system packages.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv \
    && python3 -m venv /opt/certbot \
    && /opt/certbot/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/certbot/bin/pip install --no-cache-dir certbot certbot-dns-route53 \
    && ln -sf /opt/certbot/bin/certbot /usr/local/bin/certbot \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]
