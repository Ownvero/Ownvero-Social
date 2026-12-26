# Deploying Ownvero Social on Render

> For staging, follow [STAGING.md](STAGING.md) instead. **Do not create a new production from `render.yaml` yet:** its database would be in another region than the service. That and four more points are listed at the end of STAGING.md.

1. Open [Render Blueprints](https://dashboard.render.com/blueprints) → **New Blueprint Instance** → select **`Ownvero/Ownvero-Social`**.
2. Render reads `render.yaml`, provisions PostgreSQL 16 + the web service + background scheduler + 5 GB media disk, and prompts you for your OAuth keys. Leave the ones you do not have yet empty. Render only asks when the Blueprint is first created; on an existing service, add new keys under **Environment** ([Render's Blueprint reference](https://render.com/docs/blueprint-spec)).
3. Once deployed, copy your live HTTPS URL (e.g. `https://ownvero-social.onrender.com`) and update the redirect URIs (the full list is in [providers-setup.md](providers-setup.md)):
   - **Meta (`Bang On Studio` → Unified Login):** `https://YOUR-RENDER-URL/api/v1/oauth/instagram-unified/callback`
   - **Google Cloud (`AskLibz Social` → Clients):** `https://YOUR-RENDER-URL/api/v1/oauth/youtube/callback`
   - **TikTok Developers:** `https://YOUR-RENDER-URL/api/v1/oauth/tiktok/callback`
4. In Meta **App Settings → Basic**, set Privacy Policy to `https://YOUR-RENDER-URL/privacy` and Data Deletion to `https://YOUR-RENDER-URL/data-deletion`.
5. To allow the general public (not just test users):
   - **Meta:** Complete Business Verification + request Advanced Access for `instagram_content_publish`.
   - **Google:** Click **Publish App** in Google Auth Platform → Audience + submit verification for `youtube.upload`.
   - **TikTok:** Submit the Production app for Login Kit + Content Posting API review.

## Running it

- **Copy `MASTER_KEY`** from the Environment page to a safe place. Render generates it, and a database backup cannot be used without it.
- Render uses `/api/v1/health/ready` to decide whether a new version may take over. Point an outside monitor at `/api/v1/health/worker` to hear about posts that are not going out.
- Publishing runs inside the web server on this plan. At a deploy Next.js decides when the process ends, so a post being sent may be cut off. It is then marked as failed with a request to check the platform, never sent twice. A separate worker avoids this but needs S3 storage, because a Render disk belongs to one service.
- Set `SETUP_CODE` (at least 16 characters) before the first visit. Without it nobody can create the first account.
- The 5 GB disk holds two or three videos of the largest size, for all teams together. Set `WORKSPACE_STORAGE_QUOTA_MB`, enlarge the disk, or set the `S3_*` variables.
- Backups: Render backs up the database according to its plan, but **not together with the media disk**. `scripts/backup.sh` with `DATABASE_URL` and `MEDIA_DIR` saves both. See [SELF-HOSTING.md](SELF-HOSTING.md).

## Account emails

Confirming addresses, resetting passwords and emailing invites need a [Resend](https://resend.com) account. Add your domain there, create the DNS records it shows, then set `RESEND_API_KEY` and `EMAIL_FROM` (for example `Ownvero Social <hello@yourdomain.com>`) on the web service. Until both are set, people can sign up without confirming, "Forgot password?" says it is not set up, and invite links have to be copied and sent by hand. Accounts created before the switch-on are asked to confirm at their next sign-in, except those that existed before this feature.

## Free instance limits

On Render's free plan there is no disk and the server sleeps after 15 minutes without traffic. Uploaded files are lost on every sleep, restart or deploy, and scheduled posts only go out once something wakes the server. Publish Now right after uploading works. For reliable scheduling, use the `starter` plan and 5 GB disk defined in `render.yaml` (or S3 storage plus an always-on instance).
