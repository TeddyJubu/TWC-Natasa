# The messages service in a Cloudflare Container (docs/agents/messages.md). The context is `.cloudflare/container`, written by
# `bun run messages:build container`: one bundle with everything in it, so nothing is installed here.
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
COPY . .
# A `lite` instance has 256 MiB: the heap stops well before it. One instance serves everyone: more connections than
# Vercel's two, kept for four minutes (messages/src/pools.ts).
ENV NODE_ENV=production PORT=8080 DB_POOL_MAX=6 DB_IDLE_SECONDS=240 NODE_OPTIONS=--max-old-space-size=144
USER node
EXPOSE 8080
CMD ["node", "server.cjs"]
