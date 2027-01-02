FROM node:22-slim

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build && npm run build:server

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/server.js"]
