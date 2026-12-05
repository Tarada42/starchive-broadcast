FROM node:22-alpine

ENV NODE_ENV=production
ENV PORT=8090

RUN addgroup -g 10001 -S broadcast && adduser -S -D -H -u 10001 -G broadcast broadcast

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=broadcast:broadcast . .

USER broadcast

EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8090/healthz').then(r => r.ok ? process.exit(0) : process.exit(1))"

CMD ["node", "server.mjs"]
