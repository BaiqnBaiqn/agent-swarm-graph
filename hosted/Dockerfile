# The hosted site. Build from the repository root:  docker build -f hosted/Dockerfile .
FROM node:24-bookworm-slim

# Fonts for the PNG pictures drawn on the server. The graph is laid out for Inter, as in the browser.
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-inter fonts-liberation2 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY hosted/package.json hosted/package-lock.json hosted/
RUN cd hosted && npm ci --omit=dev

# The engine and the static page's own files, served as they are, then the hosted site.
COPY swarm.js app.js style.css index.html ./
COPY sample/sample.js sample/
COPY hosted/server.mjs hosted/
COPY hosted/src hosted/src
COPY hosted/public hosted/public

ENV NODE_ENV=production DATA_DIR=/data PORT=8080
EXPOSE 8080
CMD ["node", "hosted/server.mjs"]
