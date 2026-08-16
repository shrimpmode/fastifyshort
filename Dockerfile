FROM node:24.19.0-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24.19.0-slim
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY drizzle.config.ts ./

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "--experimental-strip-types", "src/server.ts"]
