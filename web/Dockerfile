# Збирати з кореня репозиторію: docker build -f web/Dockerfile --build-arg ORIGIN=https://gov.capyland.net .
FROM node:22-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
ARG ORIGIN
ENV ORIGIN=${ORIGIN}
COPY web/ ./
COPY openapi.yaml /openapi.yaml
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 BODY_SIZE_LIMIT=4M
COPY web/package.json web/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/build ./build
# CLI (npm run cli) виконує .ts напряму, йому потрібен src/lib.
COPY web/scripts ./scripts
COPY web/src/lib ./src/lib
COPY db ./db
USER node
EXPOSE 3000
CMD ["npm", "start"]
