FROM node:22-bookworm-slim AS walker
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN VITE_API_URL=/api npm run build

FROM nginx:stable-alpine
COPY --from=walker /build/dist/ /srv/walker/
COPY admin/index.html admin/styles.css /srv/admin/
COPY admin/src/ /srv/admin/src/
COPY deploy/staging/nginx.conf /etc/nginx/nginx.conf
COPY deploy/staging/proxy.conf /etc/nginx/nob-proxy.conf
USER nginx
EXPOSE 8443 9443
ENTRYPOINT ["nginx","-g","daemon off;"]
