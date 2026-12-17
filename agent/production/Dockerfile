FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY build.mjs ./
COPY backend ./backend
COPY web ./web
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json server.mjs storage.mjs ./
COPY drizzle ./drizzle
COPY backend/advisor.mjs ./backend/
COPY --from=build /app/dist ./dist
CMD ["node", "server.mjs"]
