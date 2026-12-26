FROM --platform=$BUILDPLATFORM node:22.22.0 AS build
WORKDIR /app
ENV CI=true
RUN corepack enable
COPY . .
RUN corepack pnpm --filter @gridlock/web... install --frozen-lockfile \
    --network-concurrency=32 --fetch-timeout=120000 > /tmp/pnpm-install.log 2>&1 \
    || { tail -100 /tmp/pnpm-install.log; exit 1; }
RUN corepack pnpm --filter @gridlock/web build

FROM nginx:1.28.2-alpine AS production
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
