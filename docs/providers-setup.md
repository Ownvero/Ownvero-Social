# Operator 1-Click OAuth Setup Guide

To give your end users the **exact Postiz Cloud experience** — where they simply click **Connect Instagram** (or TikTok, YouTube, X, LinkedIn, Threads, Facebook), log in, and never touch an API key — you configure your platform OAuth apps **once** on your Ownvero Social server.

Replace `https://social.example.com` below with your real HTTPS `APP_ORIGIN`.

---

## 1. Instagram Direct Login (Recommended — No Facebook Page Required)
Users log straight into Instagram with their Creator or Business (Professional) account.

1. Open [Meta for Developers](https://developers.facebook.com/apps/) under your verified Meta Business Portfolio.
2. Add the **Instagram** product → **API setup with Instagram login**.
3. Add Redirect URI:
   ```text
   https://social.example.com/api/v1/oauth/instagram-standalone/callback
   ```
4. Under **App Settings → Basic**, set:
   - Privacy Policy URL: `https://social.example.com/privacy`
   - User Data Deletion URL: `https://social.example.com/data-deletion`
   - Terms of Service URL: `https://social.example.com/terms`
5. Set in your server `.env`:
   ```env
   INSTAGRAM_STANDALONE_APP_ID=your_instagram_app_id
   INSTAGRAM_STANDALONE_APP_SECRET=your_instagram_app_secret
   ```
6. Request **Advanced Access** via Meta App Review for:
   - `instagram_business_basic`
   - `instagram_business_content_publish`
   - `instagram_business_manage_comments` (for auto first-comments)
   - `instagram_business_manage_insights` (for analytics)
7. Switch the Meta App to **Live**. Every user can now click **Connect Instagram** and schedule immediately.

---

## 2. Instagram & Facebook via Meta Unified Login (Agencies / Full Graph API)
Uses Facebook Login for Business / Meta Unified Login (compatible with `Ownvero/CONVERSATIONAL-AUTOMATION-PLATFORM`).

1. Add Redirect URIs in your Meta App:
   - `https://social.example.com/api/v1/oauth/instagram-unified/callback`
   - `https://social.example.com/api/v1/oauth/facebook/callback`
2. Set in `.env`:
   ```env
   META_APP_ID=your_meta_app_id
   META_APP_SECRET=your_meta_app_secret
   META_UNIFIED_CONFIG_ID=optional_unified_login_config_id
   ```

---

## 3. TikTok (Login Kit v2 + Content Posting API)
- Redirect URI: `https://social.example.com/api/v1/oauth/tiktok/callback`
- Scopes: `user.info.basic`, `video.publish`, `video.upload`
- Env vars: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`

## 4. YouTube (Google OAuth 2.0 + YouTube Data API v3)
- Redirect URI: `https://social.example.com/api/v1/oauth/youtube/callback`
- Scopes: `https://www.googleapis.com/auth/youtube.upload`, `https://www.googleapis.com/auth/youtube.readonly`
- Env vars: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`

## 5. X / Twitter (OAuth 2.0 PKCE + API v2)
- Redirect URI: `https://social.example.com/api/v1/oauth/x/callback`
- Scopes: `tweet.read tweet.write users.read media offline.access`
- `media` is needed for photos and videos. Channels connected before it was added must be reconnected.
- X charges the developer account for each API call, and more for posts that contain a link. Post statistics are not read from X for this reason.
- Env vars: `X_CLIENT_ID`, `X_CLIENT_SECRET`

## 6. LinkedIn (OpenID Connect + Share on LinkedIn)
- Redirect URI: `https://social.example.com/api/v1/oauth/linkedin/callback`
- Scopes: `openid profile email w_member_social`
- Env vars: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`

## 7. Threads (Meta Threads API)
- Redirect URI: `https://social.example.com/api/v1/oauth/threads/callback`
- Scopes: `threads_basic,threads_content_publish,threads_manage_replies,threads_manage_insights`
- Add all four permissions to the Threads use case in the Meta dashboard. `threads_manage_replies` is needed for posts with several parts.
- Env vars: `THREADS_APP_ID`, `THREADS_APP_SECRET`

## 8. Bluesky (AT Protocol)
- **Zero operator setup required.** End users enter their Bluesky handle and App Password directly in **Channels** and publish live immediately.
