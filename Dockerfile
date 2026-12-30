# صورة إنتاج عامة: تعمل على أي منصة تدعم Docker (Zeabur, Koyeb, Fly.io, Railway, ...)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
