# Match the Playwright image version to the npm Playwright dependency resolved in package-lock.json (1.65.2).
FROM mcr.microsoft.com/playwright:v1.65.2-jammy

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY . .

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

EXPOSE 10000
CMD ["npm", "start"]
