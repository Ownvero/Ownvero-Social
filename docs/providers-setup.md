# Setting up the platforms

You create one developer app per platform, once. Your users then click **Connect** and never see a key. Replace `https://social.example.com` with your own `APP_ORIGIN`. After adding keys to `.env`, restart the website and the worker.

Official documentation was checked in December 2026, mostly through search results and official mirrors, because the documentation sites could not be opened directly. Items marked **confirm** had conflicting or missing statements.

## Where each platform stands

"Simulated" means tested against a stand-in that answers like the platform. **No platform has been verified with a real account yet**; use [TEST-ACCOUNT-CHECKLIST.md](TEST-ACCOUNT-CHECKLIST.md) for that.

| Platform | Implemented | Simulated | Who can connect today | Verified live |
| --- | --- | --- | --- | --- |
| Bluesky | Text, photos, video | Yes | Everyone | No |
| Instagram, direct login | Photo, carousel, Reel, Story, first comment | Yes | Testers of your Meta app | No |
| Instagram, Meta login | The same | Yes | Testers of your Meta app | No |
| Facebook Pages | Text, photos, video, Reel | Yes | Testers of your Meta app | No |
| Threads | Text, photos, carousel, video, several parts | Yes | Testers of your Meta app | No |
| TikTok | Video to the **inbox**; the person finishes and posts it in TikTok | Yes | Test users of your TikTok app | No |
| YouTube | Shorts and videos, thumbnail | Yes | Up to 100 test users | No |
| LinkedIn | Personal profile: text, photos, video. No company pages | Yes | Probably anyone once **Share on LinkedIn** is added to your app, **confirm**. The app labels it testers-only | No |
| X | Text, photos, GIF, video, threads, first reply | Yes | Anyone, if your X project is paid up. The app still labels it testers-only | No |

## Formats and limits

| Platform | Photos | Video | Text and count |
| --- | --- | --- | --- |
| Instagram | JPEG up to 8 MB. Other types and larger photos are converted | Reel 300 MB, 15 min. Story 100 MB, 60 s | 2,200. Up to 10 files. Posts per day: 50 or 100, **confirm** |
| Facebook | JPEG, PNG, GIF up to 10 MB. Others are converted | Reel: vertical, 3 to 90 s, 30 a day. Other video: size limit **confirm** | App limit of 10 photos |
| Threads | JPEG or PNG up to 8 MB | MP4 or MOV, 1 GB, 5 min | 500 (emoji count for more). 20 files. 5 different links. 250 posts a day |
| TikTok | Not supported | Sent in 10 MB parts | Text is added in TikTok |
| YouTube | Thumbnail: JPEG or PNG, 2 MB | Up to this app's 2,000 MB (YouTube allows 256 GB) | Title 100, description 5,000. About 100 uploads a day for the whole app by default |
| X | 5 MB each, larger ones are shrunk. 4 per post. GIF 15 MB | 512 MB, 20 min | 280. A link counts as 23, emoji and CJK characters as 2 |
| LinkedIn | Up to 20 photos | MP4, 500 MB, 3 s to 30 min | 3,000 |
| Bluesky | 4 photos. Shrunk to 2 MB | MP4, 300 MB | 300 |

The app checks file type, size and text length before saving. It does **not** check video length or shape. The platform refuses those, and the reason is shown on the post.

## Instagram, direct login (no Facebook Page needed)

1. In [Meta for Developers](https://developers.facebook.com/apps/), add **Instagram**, then **API setup with Instagram login**.
2. Redirect address: `https://social.example.com/api/v1/oauth/instagram-standalone/callback`
3. In **App settings, Basic**, set the privacy policy (`/privacy`), data deletion (`/data-deletion`) and terms (`/terms`) addresses.
4. Permissions: `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_business_manage_insights`.
5. Set `INSTAGRAM_STANDALONE_APP_ID` and `INSTAGRAM_STANDALONE_APP_SECRET`. These are the **Instagram** app ID and secret, not the Meta app's.

Before customers can use it: Meta business verification, App Review with Advanced Access for each permission, then Live mode. The account must be a Creator or Business account.

## Instagram with Meta login, and Facebook Pages

- Redirect addresses: `https://social.example.com/api/v1/oauth/instagram-unified/callback` and `https://social.example.com/api/v1/oauth/facebook/callback`
- Instagram permissions: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`
- Facebook permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`
- Set `META_APP_ID`, `META_APP_SECRET`, and optionally `META_UNIFIED_CONFIG_ID`.

The same review steps apply. **If someone shares several Pages or Instagram accounts, only the first one connects.** They should select just one in Meta's window. The Meta login for Instagram cannot renew itself and needs a reconnect after 60 days.

Meta stops accepting Graph API v22.0 on 20 May 2027. Test a newer version with `META_GRAPH_VERSION` before then.

## Threads

- Redirect address: `https://social.example.com/api/v1/oauth/threads/callback`
- Permissions: `threads_basic`, `threads_content_publish`, `threads_manage_replies` (posts with several parts), `threads_manage_insights`
- Set `THREADS_APP_ID` and `THREADS_APP_SECRET`: the Threads app ID, not the Meta one. Meta App Review is needed for the public.

## TikTok

- Products: **Login Kit** and **Content Posting API**. Leave **Direct Post** off, because this app only sends to the inbox.
- Redirect address: `https://social.example.com/api/v1/oauth/tiktok/callback`
- Scopes: `user.info.basic`, `user.info.stats`, `video.list`, `video.upload`. Do not request `video.publish`: it is not used. If yours differ, set `TIKTOK_SCOPES`.
- Set `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`. The app must pass TikTok's review for the public.

## YouTube

- Turn on **YouTube Data API v3** in Google Cloud and create an OAuth client of type Web application.
- Redirect address: `https://social.example.com/api/v1/oauth/youtube/callback`
- Scopes: `youtube.upload`, `youtube.readonly`
- Set `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.

While the Google app is in **Testing**, only listed test users can connect, and **they must reconnect every 7 days**. For the public, publish the app and pass Google's verification. **Confirm:** older Google pages say uploads from unverified projects are locked to private; the revision history of 2 November 2026 says that no longer applies.

## X

- Redirect address: `https://social.example.com/api/v1/oauth/x/callback`
- Type: web app (confidential client), read and write.
- Scopes: `tweet.read tweet.write users.read media offline.access`. Channels connected before `media` was added must be reconnected.
- Set `X_CLIENT_ID` and `X_CLIENT_SECRET`.
- X bills you per call: $0.015 per post, $0.20 per post with a link when checked. Set a spending limit.

## LinkedIn

- Products: **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
- Redirect address: `https://social.example.com/api/v1/oauth/linkedin/callback`
- Scopes: `openid profile email w_member_social`
- Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.

Logins last 60 days, and only approved partners can renew them, so people must reconnect. LinkedIn retires each API version after about a year; this app uses `202611`.

## Bluesky

Nothing to set up. People enter their handle and an **app password** (Bluesky: Settings, Privacy and security, App passwords), not their normal password. For their own server, use the API's `serviceUrl` field; it must be a public https address.

## What the messages mean

| Message | What to do |
| --- | --- |
| "may already be live… Check X before you publish it again" | The platform did not answer, or the server stopped, after the post was sent. Look at the account first. Publish again only if it is not there. |
| "access has expired or was revoked. Reconnect it on the Channels page" | Connect the channel again. |
| "was not connected because access was not given" | They pressed Cancel, or the account is not a tester yet. |
| "This connection link expired, was already used, or was started by someone else" | Click Connect again in the same browser and account. |
| "Sign in at … first" | The address in the browser differs from the one used to sign in. Use `APP_ORIGIN` everywhere. |
| "the app must be on a public HTTPS address" | Set `APP_ORIGIN` to your https address, or use S3 storage. |
| "is on a private network" | The webhook or Bluesky server is not on the public internet. See [SELF-HOSTING.md](SELF-HOSTING.md). |

At startup the server also logs lines beginning with `[config]` for settings that will cause trouble later.

## Sources

- Instagram: [content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)
- Meta: [Graph API versions](https://developers.facebook.com/docs/graph-api/changelog), [Reels publishing](https://developers.facebook.com/docs/video-api/guides/reels-publishing), [Page photos](https://developers.facebook.com/docs/graph-api/reference/page/photos)
- Threads: [posts](https://developers.facebook.com/documentation/threads/posts)
- TikTok: [media transfer](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide), [sharing guidelines](https://developers.tiktok.com/content-sharing-guidelines)
- YouTube: [revision history](https://developers.google.com/youtube/v3/revision_history), [uploads](https://developers.google.com/youtube/v3/docs/videos/insert), [Google app audience](https://support.google.com/cloud/answer/15549945)
- X: [media](https://docs.x.com/x-api/media/quickstart/best-practices), [pricing](https://docs.x.com/x-api/getting-started/pricing)
- LinkedIn: [videos](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api?view=li-lms-2026-11), [login renewal](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens)
- Bluesky: [video](https://bsky.social/about/blog/09-11-2024-video)
