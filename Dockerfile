FROM mcr.microsoft.com/playwright:v1.65.2-jammy

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

EXPOSE 10000
CMD ["npm", "start"]
