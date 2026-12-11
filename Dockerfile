FROM mcr.microsoft.com/playwright:v1.65.2-jammy

WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund

COPY . .

RUN echo "===== SOURCE FILE CHECK =====" \
    && pwd \
    && find src -maxdepth 3 -type f -print \
    && echo "===== BUILD START =====" \
    && npm run build \
    && npm prune --omit=dev --no-audit --no-fund

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

EXPOSE 10000
CMD ["npm", "start"]
