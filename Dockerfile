FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv git ca-certificates && rm -rf /var/lib/apt/lists/*
# Official Apache-2.0 Muse Gadget SDK, pinned to the audited commit.
RUN python3 -m venv /opt/muse-sdk && /opt/muse-sdk/bin/pip install --no-cache-dir 'musegadget @ git+https://github.com/meta/muse-gadget-sdk.git@71246d01aa4c1290273d78946af3cca5c65efc35#subdirectory=linux'
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /opt/muse-sdk /opt/muse-sdk
COPY --from=builder --chown=node:node /app /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MUSE_PYTHON=/opt/muse-sdk/bin/python PORT=10000 HOSTNAME=0.0.0.0
USER node
EXPOSE 10000
CMD ["npm", "start", "--", "--hostname", "0.0.0.0"]
