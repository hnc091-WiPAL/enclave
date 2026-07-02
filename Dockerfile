# Enclave — single-container deployment (client build + gateway).
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package*.json ./
COPY --from=build /app/server ./server
COPY --from=build /app/client/dist ./client/dist
RUN npm ci --ignore-scripts --omit=dev --workspace server
# SQLite lives here — mount a volume at /app/server/data to persist it.
RUN mkdir -p server/data
EXPOSE 8787
CMD ["node", "server/src/index.js"]
