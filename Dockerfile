# Execution.so, self-hosted. `docker compose up` builds and runs this; see README.md.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The build needs the dev dependencies (tsx, vite, esbuild).
RUN npm ci --include=dev
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production PORT=3000 SELF_HOSTED=true
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
COPY docker-entrypoint.sh ./
# /data holds the generated secrets; docker-compose.yml mounts a volume over it.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
ENTRYPOINT ["sh", "/app/docker-entrypoint.sh"]
CMD ["node", "dist/index.cjs"]
