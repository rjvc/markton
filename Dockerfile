# The base image is pinned by digest: the 22-alpine tag moves, the digest says exactly what gets built.
# Dependabot proposes the new digest when the base image is updated (.github/dependabot.yml).
FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694
LABEL org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data
# git: automatic backup of the notes to a repository (BACKUP_GIT_REPO)
RUN apk add --no-cache git
WORKDIR /app
COPY server.js ./
COPY welcome ./welcome
# The license and the third-party notices (libraries and fonts in public/vendor) ship with the image
COPY LICENSE THIRD_PARTY_NOTICES ./
COPY lib ./lib
COPY public ./public
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]
