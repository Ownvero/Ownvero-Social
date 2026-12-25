# Test-account publishing checklist

Nothing here has been run yet. **Every step below contacts a real platform, so get approval for the named account before starting.** One line of evidence per step is enough: date, account, post link, result.

## Before you start

- [ ] Written approval names the test account for each platform and who may post to it.
- [ ] Every account was made for testing: no customers, no followers who matter, no shared passwords.
- [ ] A separate staging server on public HTTPS, with its own database, `MASTER_KEY` and `DEMO_MODE=false`.
- [ ] `/api/v1/health/ready` and `/api/v1/health/worker` both answer 200.
- [ ] The account is added as a tester in the platform's developer console (not needed for Bluesky).
- [ ] X: a spending limit is set. X charges for every post, and more for posts with a link.
- [ ] Test files: a 60 KB JPEG, a 6 MB PNG, a sideways phone photo, a 10-second vertical MP4, a phone MOV, and one MP4 near each platform's limit.

Start with Bluesky, which needs no approval, then YouTube set to private, then TikTok (inbox only). Leave X for last because it costs money.

## Every platform

- [ ] **Connect.** The name shown belongs to the test account. Press Cancel once and check that the message makes sense.
- [ ] **Post now,** text or the smallest allowed media. It appears once, and the link in the app opens it.
- [ ] **Schedule** for 5 minutes ahead and close the browser. It goes out within a minute of its time.
- [ ] **Stop the worker during an upload** (`docker compose kill worker`), start it again, wait 6 minutes. There is at most one post, and the app reports it truthfully.
- [ ] **Remove the app's access** in the platform's settings, then post. The app asks for a reconnect. Reconnect and post again.
- [ ] **Renewal.** Leave the channel unused past its access period, then post (see the last column below).
- [ ] **Clean up.** Delete the test posts and disconnect the channel.

## Per platform

| Platform | Also check | Renewal test |
| --- | --- | --- |
| Bluesky | 4 photos of more than 2 MB each; one MP4; a clickable link and hashtag; an account on its own server | None; signs in for each post |
| YouTube | Private Short and private long video; thumbnail; title, tags and category arrive; the video stays as visible as you chose | After 1 hour, and after 7 days while the Google app is in Testing |
| TikTok | The video arrives in the **inbox**, not on the profile; a video over 20 MB (sent in parts); finishing it in the app | After 1 day |
| Instagram, both logins | JPEG; PNG (converted); mixed carousel; Reel with cover; Story; first comment; trial Reel if the account has them | Direct login: after 46 days it renews itself. Meta login: reconnect after 60 days |
| Threads | Text; carousel; video; a post in 3 parts, in order | After 46 days it renews itself |
| Facebook Page | Text; one photo; several photos; WebP (converted); video; Reel. With several Pages, check which one connects | None expected |
| LinkedIn | Text with a hashtag and brackets; several photos; MP4 | Reconnect after 60 days |
| X | Text; 4 photos; GIF; video; a thread of 3; first reply; Japanese or emoji text near the limit | After 2 hours |

## Result

A platform counts as live-verified only when every line passes on a real account. Record it in the table in `BUILD-STATUS.md` with the date. Move it to "open to everyone" in the app only after the platform has approved the app as well.
