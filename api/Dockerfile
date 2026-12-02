FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app/api
COPY api/package*.json ./
COPY api/prisma ./prisma
RUN npm ci --omit=optional
COPY api/ ./
RUN npm run build

FROM build AS runtime
RUN npm prune --omit=dev --omit=optional --ignore-scripts
ENV NODE_ENV=development
ENV PROJECT_ROOT=/app
ENV MEDIA_ROOT=/data
USER node
EXPOSE 3001
CMD ["node", "dist/src/main.js"]
