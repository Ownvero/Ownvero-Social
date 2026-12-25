# Postiz Feature Parity Matrix

"Implemented" means the code exists and passes tests against simulated platforms. No platform has been verified with a real account yet; see `docs/providers-setup.md`.

| Feature Area | Postiz Behavior | Ownvero Social | Status |
| --- | --- | --- | --- |
| **1-Click Instagram Login (Standalone)** | Connect Instagram Creator/Business directly without a Facebook Page | `instagram-standalone` OAuth + 60-day token exchange + Reels/Carousel/Feed/Story + First Comment | Implemented |
| **Instagram via Meta Unified / FB Login** | Connect Instagram through Meta Business / Facebook Page | `instagram-unified` OAuth + `config_id` support + full Graph publishing | Implemented |
| **Core Social Channels (9 total)** | Multi-platform scheduling | Instagram Standalone, Instagram Unified, TikTok (inbox only), YouTube, X, LinkedIn (personal profiles only), Threads, Facebook Pages, Bluesky | Implemented, tested with simulated platforms |
| **Visual Publishing Calendar** | Month, Week, List, Queue views + drag/drop reschedule | Month & Queue/List views + drag-and-drop + filters. No Week view | Partial |
| **Multi-Channel Composer** | Global post + per-channel overrides, threads, carousels | Global + per-channel editor, multi-slide threads/carousels, format selector | Implemented |
| **Live Platform Previews** | Real-time preview per network | Accurate previews for Instagram, TikTok, YouTube, X, LinkedIn, Threads, Facebook, Bluesky | Implemented |
| **Channel Posting Time Slots** | Per-channel weekly schedule + "Add to Queue" | Per-channel weekly slots + automatic next-available slot scheduler | Implemented |
| **Auto First-Comment & Plugs** | Delayed first comment / engagement-triggered CTA | First comment on X and Instagram, right after publishing + reusable Auto-Plugs manager. No delay, and no trigger on likes or comments | Partial |
| **Short links** | Link shortening and click tracking | The setting is stored but does nothing yet, and the app does not offer it | Not implemented |
| **Recurring / Evergreen Posts** | Repeat posts on interval | Configurable repeat interval (`NONE`, `WEEKLY`, `BIWEEKLY`, `MONTHLY`) spawned by worker | Implemented |
| **Media Library** | Upload, organize, attach images & videos | Upload in parts that resumes after an interruption (local/S3), folder filters, preview grid, Composer picker | Implemented |
| **Content Repurposing Studio** | Rewrite, hook generator, thread splitter, repurpose | Built-in repurposer + hook/thread generator (offline deterministic + optional OpenAI upgrade) | Implemented |
| **Analytics & Insights** | Channel metrics, deltas, top posts | 7d/14d/30d/90d charts, follower deltas, per-channel breakdown, CSV export | Implemented |
| **Team Workspaces & Approvals** | Multi-org, RBAC, post approval workflow | Multi-workspace switcher, invites, RBAC, `IN_REVIEW -> APPROVED` audit trail | Implemented |
| **Signatures & Tags** | Reusable footers & color-coded campaign tags | Workspace signatures & color tags selectable in Composer & Calendar | Implemented |
| **Public REST API & Webhooks** | Programmatic scheduling & event webhooks | `/api/v1/public/*` with hashed `ovp_live_` API keys + HMAC-SHA256 webhooks | Implemented |
| **SaaS Operator & Meta Review Ready** | Privacy, deletion, OAuth setup diagnostics | `/privacy`, `/data-deletion`, `/terms`, live OAuth Readiness Console | Implemented |
