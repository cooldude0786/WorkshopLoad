# Build/dependency stage keeps the runtime image free of build tooling.
FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S app && adduser -S app -G app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

USER app
EXPOSE 3000
CMD ["node", "src/server.js"]
