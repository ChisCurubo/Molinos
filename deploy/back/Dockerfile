# API Node/TS del ERP Molinos. Contexto de build = raiz del repo backend.
FROM node:22-alpine
RUN apk add --no-cache tzdata
ENV TZ=America/Bogota
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
# tsc ya compila limpio (el pipeline corre `tsc --noEmit`): si falla, el build de la imagen debe fallar.
RUN npx tsc && test -f build/app.js
ENV NODE_ENV=production
# La API no necesita root: si alguien la compromete, no controla el contenedor.
USER node
EXPOSE 3005
CMD ["node", "build/app.js"]
