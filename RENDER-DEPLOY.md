# Website UI Extractor — Render test deployment

This package is configured for a Render Docker Web Service. The UI, extraction API, and extracted-site preview are served from one port because Render exposes one public HTTP port per web service.

## Deploy (no local Node.js required)

1. Create a GitHub repository and upload the **contents** of this folder (not the enclosing ZIP).
2. In Render, choose **New → Web Service** and connect that GitHub repository.
3. Render should detect `render.yaml`. If configuring manually, choose **Docker** as the runtime and keep the Dockerfile path as `./Dockerfile`.
4. Choose the **Free** instance for a test deployment.
5. Add environment variables:
   - `APP_USERNAME`: choose a private username.
   - `APP_PASSWORD`: choose a strong, private password.
6. Deploy. When the build finishes, open the `onrender.com` URL. The browser will ask for the username and password.

## Important free-tier limitations

- Free Render web services sleep after 15 minutes without inbound traffic and can take about a minute to wake.
- The free instance has 512 MB RAM and 0.1 CPU. Chromium can exceed this on large or complex sites, so extraction may fail or the service may restart. Start with small websites and one page.
- The filesystem is ephemeral. Extracted files and ZIPs can disappear after a restart, redeploy, or spin-down. Download the ZIP as soon as extraction completes.
- Preview pages are sandboxed for security. Some extracted websites that depend on same-origin APIs, popups, or special browser permissions may not behave exactly like the live site.
- This is intended for private testing, not production or multiple users.

## Local development

`npm install` then `npm start`. The production basic-auth gate is only enabled when `NODE_ENV=production`.
