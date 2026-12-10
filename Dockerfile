# Panda Hub bridge with the web app, for a home server, NAS or Raspberry Pi.
# Run it with host networking so it can find devices on your network:
#   docker run -d --network host -e PANDA_HUB_TOKEN=<long random secret> -v panda-hub:/data ghcr.io/kbaker827/panda-hub
# The JavaScript is the same on every CPU, so it's built once on the build machine.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --ignore-scripts \
  && npm run build -w @panda-hub/core \
  && npm run build -w @panda-hub/bridge \
  && npm run build:web -w @panda-hub/app

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/bridge/package.json apps/bridge/
COPY apps/app/package.json apps/app/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --omit=dev --ignore-scripts -w @panda-hub/bridge -w @panda-hub/core && npm cache clean --force
COPY --from=build /src/packages/core/dist packages/core/dist
COPY --from=build /src/apps/bridge/dist apps/bridge/dist
COPY --from=build /src/apps/app/dist web
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
# Listening beyond this computer needs PANDA_HUB_TOKEN; the bridge refuses to start without it.
ENV PANDA_HUB_HOST=0.0.0.0 PANDA_HUB_PORT=8787 PANDA_HUB_DATA=/data PANDA_HUB_WEB=/app/web
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PANDA_HUB_PORT||8787)+'/api/health',{headers:{authorization:'Bearer '+(process.env.PANDA_HUB_TOKEN||'')}}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/bridge/dist/index.js"]
