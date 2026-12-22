# Deploying Ownvero Social on Render

1. Open [Render Blueprints](https://dashboard.render.com/blueprints) → **New Blueprint Instance** → select **`Ownvero/SOCIAL-PUBLISHING-PLATFORM`**.
2. Render reads `render.yaml`, provisions PostgreSQL 16 + the web service + background scheduler + 5 GB media disk, and prompts you for your OAuth keys (`META_APP_ID`, `META_APP_SECRET`, `META_UNIFIED_CONFIG_ID`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`).
3. Once deployed, copy your live HTTPS URL (e.g. `https://ownvero-social.onrender.com`) and update the 3 redirect URIs:
   - **Meta (`Bang On Studio` → Unified Login):** `https://YOUR-RENDER-URL/api/v1/oauth/instagram-unified/callback`
   - **Google Cloud (`AskLibz Social` → Clients):** `https://YOUR-RENDER-URL/api/v1/oauth/youtube/callback`
   - **TikTok Developers:** `https://YOUR-RENDER-URL/api/v1/oauth/tiktok/callback`
4. In Meta **App Settings → Basic**, set Privacy Policy to `https://YOUR-RENDER-URL/privacy` and Data Deletion to `https://YOUR-RENDER-URL/data-deletion`.
5. To allow the general public (not just test users):
   - **Meta:** Complete Business Verification + request Advanced Access for `instagram_content_publish`.
   - **Google:** Click **Publish App** in Google Auth Platform → Audience + submit verification for `youtube.upload`.
   - **TikTok:** Submit the Production app for Login Kit + Content Posting API review.

## Account emails

Confirming addresses, resetting passwords and emailing invites need a [Resend](https://resend.com) account. Add your domain there, create the DNS records it shows, then set `RESEND_API_KEY` and `EMAIL_FROM` (for example `Ownvero Social <hello@yourdomain.com>`) on the web service. Until both are set, people can sign up without confirming, "Forgot password?" says it is not set up, and invite links have to be copied and sent by hand. Accounts created before the switch-on are asked to confirm at their next sign-in, except those that existed before this feature.

## Free instance limits

On Render's free plan there is no disk and the server sleeps after 15 minutes without traffic. Uploaded files are lost on every sleep, restart or deploy, and scheduled posts only go out once something wakes the server. Publish Now right after uploading works. For reliable scheduling, use the `starter` plan and 5 GB disk defined in `render.yaml` (or S3 storage plus an always-on instance).
