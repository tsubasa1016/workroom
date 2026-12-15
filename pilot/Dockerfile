FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY i18n.js auth.js server.js store.js ui.js planning.js workroom.js workroom.css ./
ENV NODE_ENV=production
USER node
CMD ["node", "server.js"]
