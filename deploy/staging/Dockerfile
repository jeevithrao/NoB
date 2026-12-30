FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS walker
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
COPY shared/geo.ts /build/shared/geo.ts
RUN VITE_API_URL=/api npm run build

FROM nginx:stable-alpine@sha256:f0727776f9401cbf050049551a438f4a5343b007220b14c9432af54a0bb9a849
COPY --from=walker /build/frontend/dist/ /srv/walker/
COPY admin/index.html admin/styles.css /srv/admin/
COPY admin/src/ /srv/admin/src/
COPY admin/assets/ /srv/admin/assets/
COPY deploy/staging/nginx.conf /etc/nginx/nginx.conf
COPY deploy/staging/proxy.conf /etc/nginx/nob-proxy.conf
USER nginx
EXPOSE 8443 9443
ENTRYPOINT ["nginx","-g","daemon off;"]
