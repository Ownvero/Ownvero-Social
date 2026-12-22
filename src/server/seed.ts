import fs from 'node:fs';
import path from 'node:path';
import type { DbClient } from './db';
import { encryptSecret, hashPassword } from './crypto';
import { getLocalMediaDir } from './media';

function writeSampleSvgAsset(filename: string, title: string, subtitle: string, bg: string, fg: string): number {
  const dir = getLocalMediaDir();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <rect width="1080" height="1080" fill="${bg}"/>
  <rect x="72" y="72" width="936" height="936" rx="28" fill="none" stroke="${fg}" stroke-opacity="0.18" stroke-width="3"/>
  <text x="120" y="210" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="600" fill="${fg}" fill-opacity="0.65">OWNVERO STUDIO</text>
  <text x="120" y="520" font-family="system-ui, -apple-system, sans-serif" font-size="76" font-weight="700" fill="${fg}">${title}</text>
  <text x="120" y="610" font-family="system-ui, -apple-system, sans-serif" font-size="38" fill="${fg}" fill-opacity="0.8">${subtitle}</text>
  <rect x="120" y="840" width="240" height="10" rx="5" fill="${fg}" fill-opacity="0.85"/>
</svg>`;
  const target = path.join(dir, filename);
  fs.writeFileSync(target, svg, 'utf8');
  return Buffer.byteLength(svg, 'utf8');
}

export async function ensureDemoSeeded(db: DbClient): Promise<void> {
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM users WHERE email = 'demo@ownvero.local' LIMIT 1"
  );
  if (existing.rows.length > 0) return;

  const userId = 'usr_demo_owner';
  const wsPrimary = 'ws_ownvero_studio';
  const wsClient = 'ws_client_brand';

  await db.query(
    `INSERT INTO users (id, email, name, password_hash, is_operator)
     VALUES ($1, 'demo@ownvero.local', 'Liban (Ownvero Studio)', $2, TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [userId, hashPassword('OwnveroDemo123!')]
  );

  await db.query(
    `INSERT INTO workspaces (id, name, slug, timezone, brand_color, require_approval)
     VALUES
       ($1, 'Ownvero Creator HQ', 'ownvero-creator-hq', 'Europe/London', '#18181B', FALSE),
       ($2, 'Northstar Client Brand', 'northstar-client', 'America/New_York', '#0F766E', TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [wsPrimary, wsClient]
  );

  await db.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role)
     VALUES ($1, $3, 'OWNER'), ($2, $3, 'OWNER')
     ON CONFLICT DO NOTHING`,
    [wsPrimary, wsClient, userId]
  );

  // Signatures
  await db.query(
    `INSERT INTO signatures (id, workspace_id, name, content, auto_append)
     VALUES
       ('sig_launch', $1, 'Product Launch CTA', 'Try the full workflow free at ownvero.com', FALSE),
       ('sig_newsletter', $1, 'Weekly Breakdown', 'Follow for weekly creator ops & distribution breakdowns.', FALSE)
     ON CONFLICT (id) DO NOTHING`,
    [wsPrimary]
  );

  // Tags
  await db.query(
    `INSERT INTO tags (id, workspace_id, name, color)
     VALUES
       ('tag_launch', $1, 'Launch', '#0F766E'),
       ('tag_reels', $1, 'Short-Form', '#D97706'),
       ('tag_evergreen', $1, 'Evergreen', '#2563EB'),
       ('tag_case', $1, 'Case Study', '#7C3AED')
     ON CONFLICT (id) DO NOTHING`,
    [wsPrimary]
  );

  // Connected Sandbox Channels (so demo works immediately out of the box)
  const channels = [
    {
      id: 'ch_ig_main',
      provider: 'instagram-standalone',
      extId: '17841400991234567',
      username: 'ownverostudio',
      name: 'Ownvero Studio',
      url: 'https://instagram.com/ownverostudio',
      slots: [
        { day: 1, time: '10:00' },
        { day: 3, time: '14:00' },
        { day: 5, time: '11:00' },
      ],
    },
    {
      id: 'ch_tt_main',
      provider: 'tiktok',
      extId: 'tt_open_90812',
      username: 'ownverostudio',
      name: 'Ownvero TikTok',
      url: 'https://tiktok.com/@ownverostudio',
      slots: [
        { day: 1, time: '18:00' },
        { day: 2, time: '18:00' },
        { day: 4, time: '18:00' },
      ],
    },
    {
      id: 'ch_yt_main',
      provider: 'youtube',
      extId: 'UC_ownvero_demo_01',
      username: 'ownvero',
      name: 'Ownvero YouTube',
      url: 'https://youtube.com/@ownvero',
      slots: [
        { day: 2, time: '16:00' },
        { day: 5, time: '16:00' },
      ],
    },
    {
      id: 'ch_x_main',
      provider: 'x',
      extId: '18823491022',
      username: 'ownvero',
      name: 'Ownvero on X',
      url: 'https://x.com/ownvero',
      slots: [
        { day: 1, time: '09:00' },
        { day: 2, time: '09:00' },
        { day: 3, time: '09:00' },
        { day: 4, time: '09:00' },
        { day: 5, time: '09:00' },
      ],
    },
    {
      id: 'ch_li_main',
      provider: 'linkedin',
      extId: 'li_person_ownvero',
      username: 'ownvero-hq',
      name: 'Ownvero LinkedIn',
      url: 'https://linkedin.com/company/ownvero',
      slots: [
        { day: 2, time: '08:30' },
        { day: 4, time: '08:30' },
      ],
    },
    {
      id: 'ch_th_main',
      provider: 'threads',
      extId: 'th_99182736',
      username: 'ownverostudio',
      name: 'Ownvero Threads',
      url: 'https://threads.net/@ownverostudio',
      slots: [
        { day: 1, time: '13:00' },
        { day: 4, time: '13:00' },
      ],
    },
  ];

  const expiry60d = new Date(Date.now() + 54 * 86_400_000).toISOString();
  for (const c of channels) {
    await db.query(
      `INSERT INTO social_channels (
         id, workspace_id, provider, external_account_id, username, display_name,
         profile_url, connection_mode, status, access_token_enc, refresh_token_enc,
         token_expires_at, scopes, posting_slots, metadata, last_synced_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'sandbox', 'CONNECTED', $8, $9, $10::timestamptz, $11::jsonb, $12::jsonb, $13::jsonb, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        c.id,
        wsPrimary,
        c.provider,
        c.extId,
        c.username,
        c.name,
        c.url,
        encryptSecret(`sandbox_access_${c.id}`),
        encryptSecret(`sandbox_refresh_${c.id}`),
        expiry60d,
        JSON.stringify(['basic', 'content_publish', 'insights']),
        JSON.stringify(c.slots),
        JSON.stringify({ seeded: true }),
      ]
    );
  }

  // Sample Media Assets
  const b1 = writeSampleSvgAsset('med_seed_launch.svg', '1-Click Publishing', 'Schedule Reels, Shorts, and Threads in one calm calendar.', '#18181B', '#FAFAFA');
  const b2 = writeSampleSvgAsset('med_seed_carousel.svg', 'Creator Workflow', 'Write once, tailor per channel, ship on time.', '#F4F4F0', '#18181B');
  const b3 = writeSampleSvgAsset('med_seed_metrics.svg', 'Q4 Growth Report', '+42% reach across Instagram, TikTok, and YouTube.', '#0F766E', '#F0FDFA');

  await db.query(
    `INSERT INTO media_assets (id, workspace_id, uploaded_by, filename, mime_type, kind, bytes, width, height, storage_driver, storage_key, public_url, folder, tags, alt_text)
     VALUES
       ('med_seed_1', $1, $2, 'launch-cover-1080.svg', 'image/svg+xml', 'image', $3, 1080, 1080, 'local', 'med_seed_launch.svg', '/api/v1/media/file/med_seed_launch.svg', 'Launches', '["launch","instagram"]'::jsonb, 'Ownvero Social launch cover'),
       ('med_seed_2', $1, $2, 'workflow-carousel-01.svg', 'image/svg+xml', 'image', $4, 1080, 1080, 'local', 'med_seed_carousel.svg', '/api/v1/media/file/med_seed_carousel.svg', 'Carousels', '["workflow","carousel"]'::jsonb, 'Creator workflow slide'),
       ('med_seed_3', $1, $2, 'q4-growth-card.svg', 'image/svg+xml', 'image', $5, 1080, 1080, 'local', 'med_seed_metrics.svg', '/api/v1/media/file/med_seed_metrics.svg', 'Analytics', '["metrics","linkedin"]'::jsonb, 'Q4 growth card')
     ON CONFLICT (id) DO NOTHING`,
    [wsPrimary, userId, b1, b2, b3]
  );

  // Sample Auto-Plug
  await db.query(
    `INSERT INTO auto_plugs (id, workspace_id, channel_id, name, trigger_type, trigger_threshold, delay_minutes, content, enabled, trigger_count)
     VALUES
       ('plug_ig_first', $1, 'ch_ig_main', 'Instagram Hashtag First Comment', 'AFTER_PUBLISH', 0, 1, '#creatorops #socialmedia #contentworkflow #instagramreels', TRUE, 14),
       ('plug_x_cta', $1, 'ch_x_main', 'X Follow-up Comment', 'AFTER_PUBLISH', 0, 10, 'If this breakdown helped, grab the full Notion template + checklist at ownvero.com/templates', TRUE, 6)
     ON CONFLICT (id) DO NOTHING`,
    [wsPrimary]
  );

  // Seed Calendar Posts (Past published, Today/Tomorrow queued, In Review, Draft)
  const now = Date.now();
  const day = 86_400_000;
  const seedPosts = [
    {
      id: 'pst_seed_1',
      title: 'Instagram Standalone Login Launch',
      content: 'Connect your Instagram Creator or Business account in 1 click — zero Facebook Page setup required. Schedule Reels, Carousels, Stories, and auto first-comments from one workspace.',
      status: 'PUBLISHED',
      scheduledAt: new Date(now - 2 * day).toISOString(),
      publishedAt: new Date(now - 2 * day).toISOString(),
      repeat: 'NONE',
      tags: ['tag_launch'],
      variants: [
        {
          id: 'var_seed_1a',
          channelId: 'ch_ig_main',
          provider: 'instagram-standalone',
          format: 'CAROUSEL',
          items: [{ id: 's1', text: 'Connect Instagram in 1 click — no Facebook Page needed. Swipe through the new Ownvero Social publishing flow.', mediaIds: ['med_seed_1', 'med_seed_2'] }],
          firstComment: '#instagramtips #socialmediamanager #creatorworkflow',
          status: 'PUBLISHED',
          extId: 'ig_1802918231',
          extUrl: 'https://instagram.com/ownverostudio',
        },
        {
          id: 'var_seed_1b',
          channelId: 'ch_x_main',
          provider: 'x',
          format: 'THREAD',
          items: [
            { id: 's1', text: '1/2 We just shipped 1-click Instagram Login inside Ownvero Social. No Meta developer portal for your users. No Facebook Page required.', mediaIds: ['med_seed_1'] },
            { id: 's2', text: '2/2 Schedule Reels, Carousels, YouTube Shorts, TikToks, LinkedIn posts, and X threads from one calm calendar.', mediaIds: [] },
          ],
          firstComment: null,
          status: 'PUBLISHED',
          extId: 'x_1928371928',
          extUrl: 'https://x.com/ownvero/status/1928371928',
        },
      ],
    },
    {
      id: 'pst_seed_2',
      title: 'Multi-Channel Repurposing Walkthrough',
      content: 'Write one core story on Monday morning, tailor hooks for X, LinkedIn, Instagram, and Threads in 90 seconds, and let the queue handle every time slot.',
      status: 'QUEUED',
      scheduledAt: new Date(now + 1 * day).toISOString(),
      publishedAt: null,
      repeat: 'WEEKLY',
      tags: ['tag_evergreen', 'tag_reels'],
      variants: [
        {
          id: 'var_seed_2a',
          channelId: 'ch_ig_main',
          provider: 'instagram-standalone',
          format: 'REEL',
          items: [{ id: 's1', text: 'Write once on Monday. Tailor per channel in 90 seconds. Let the queue ship while you film.', mediaIds: ['med_seed_2'] }],
          firstComment: 'Full breakdown template linked in bio.',
          status: 'QUEUED',
          extId: null,
          extUrl: null,
        },
        {
          id: 'var_seed_2b',
          channelId: 'ch_li_main',
          provider: 'linkedin',
          format: 'POST',
          items: [{ id: 's1', text: 'Most social teams burn 6 hours a week copy-pasting the same announcement across 6 tabs.\n\nHere is our 1-brief -> 6-channel workflow with per-network overrides and automatic first comments.', mediaIds: ['med_seed_2'] }],
          firstComment: 'See the full architecture notes at ownvero.com',
          status: 'QUEUED',
          extId: null,
          extUrl: null,
        },
        {
          id: 'var_seed_2c',
          channelId: 'ch_th_main',
          provider: 'threads',
          format: 'POST',
          items: [{ id: 's1', text: 'Unpopular opinion: cross-posting identical copy kills reach. Write one core idea, then tweak the first line for each network.', mediaIds: [] }],
          firstComment: null,
          status: 'QUEUED',
          extId: null,
          extUrl: null,
        },
      ],
    },
    {
      id: 'pst_seed_3',
      title: 'Q4 Creator Distribution Benchmark',
      content: 'We analyzed 1,400 scheduled posts across Instagram Reels, TikTok, and YouTube Shorts. Posting consistently inside 3 weekly slots beat daily random uploads by 42%.',
      status: 'IN_REVIEW',
      scheduledAt: new Date(now + 3 * day).toISOString(),
      publishedAt: null,
      repeat: 'NONE',
      tags: ['tag_case'],
      variants: [
        {
          id: 'var_seed_3a',
          channelId: 'ch_li_main',
          provider: 'linkedin',
          format: 'CAROUSEL',
          items: [{ id: 's1', text: 'We analyzed 1,400 scheduled posts across Reels, TikTok, and Shorts.\n\nConsistency inside 3 predictable time slots outperformed daily random posting by 42%.', mediaIds: ['med_seed_3'] }],
          firstComment: null,
          status: 'IN_REVIEW',
          extId: null,
          extUrl: null,
        },
        {
          id: 'var_seed_3b',
          channelId: 'ch_tt_main',
          provider: 'tiktok',
          format: 'REEL',
          items: [{ id: 's1', text: '3 scheduled slots a week beat daily random posting by 42%. Here is the exact data.', mediaIds: ['med_seed_3'] }],
          firstComment: null,
          status: 'IN_REVIEW',
          extId: null,
          extUrl: null,
        },
      ],
    },
    {
      id: 'pst_seed_4',
      title: 'Behind the Scenes: Ownvero Queue Architecture',
      content: 'Draft notes on how we use PostgreSQL SKIP LOCKED queues + encrypted OAuth vaults so scheduled posts never double-fire.',
      status: 'DRAFT',
      scheduledAt: new Date(now + 5 * day).toISOString(),
      publishedAt: null,
      repeat: 'NONE',
      tags: ['tag_launch'],
      variants: [
        {
          id: 'var_seed_4a',
          channelId: 'ch_yt_main',
          provider: 'youtube',
          format: 'SHORT',
          items: [{ id: 's1', text: 'How we engineered a social scheduler that never double-posts (PostgreSQL SKIP LOCKED in 60 seconds).', mediaIds: ['med_seed_1'] }],
          firstComment: null,
          status: 'DRAFT',
          extId: null,
          extUrl: null,
        },
      ],
    },
  ];

  for (const p of seedPosts) {
    await db.query(
      `INSERT INTO posts (id, workspace_id, created_by, title, global_content, status, scheduled_at, published_at, repeat_interval)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9)
       ON CONFLICT (id) DO NOTHING`,
      [p.id, wsPrimary, userId, p.title, p.content, p.status, p.scheduledAt, p.publishedAt, p.repeat]
    );
    for (const tagId of p.tags) {
      await db.query('INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        p.id,
        tagId,
      ]);
    }
    for (const v of p.variants) {
      await db.query(
        `INSERT INTO post_variants (
           id, post_id, workspace_id, channel_id, provider, format, items,
           first_comment, status, scheduled_at, published_at, external_post_id, external_url, next_attempt_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::timestamptz, $11::timestamptz, $12, $13, $10::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          v.id,
          p.id,
          wsPrimary,
          v.channelId,
          v.provider,
          v.format,
          JSON.stringify(v.items),
          v.firstComment,
          v.status,
          p.scheduledAt,
          p.publishedAt,
          v.extId,
          v.extUrl,
        ]
      );
    }
  }

  // 30 Days of Deterministic Channel Analytics
  const baseFollowers: Record<string, number> = {
    ch_ig_main: 24800,
    ch_tt_main: 41200,
    ch_yt_main: 18400,
    ch_x_main: 12900,
    ch_li_main: 9600,
    ch_th_main: 6150,
  };

  // Stored like real readings: impressions and likes are all-time totals, not daily amounts.
  const totals = channels.map(() => ({ impressions: 250_000, likes: 40_000 }));
  for (let d = 29; d >= 0; d--) {
    const dt = new Date(now - d * day);
    const dateStr = dt.toISOString().slice(0, 10);
    for (let ci = 0; ci < channels.length; ci++) {
      const ch = channels[ci]!;
      const wave = Math.sin((30 - d + ci * 2) * 0.45) * 0.25 + 1;
      const growth = (30 - d) * (18 + ci * 7);
      const followers = (baseFollowers[ch.id] ?? 5000) + growth;
      const impressions = Math.round((3200 + ci * 950) * wave);
      const reach = Math.round(impressions * 0.74);
      const likes = Math.round(impressions * (0.042 + ci * 0.003));
      const comments = Math.round(likes * 0.09);
      const shares = Math.round(likes * 0.14);
      const clicks = Math.round(impressions * 0.018);
      const engagements = likes + comments + shares;
      const total = totals[ci]!;
      total.impressions += impressions;
      total.likes += likes;

      await db.query(
        `INSERT INTO channel_analytics_daily (
           channel_id, workspace_id, metric_date, followers, impressions, reach,
           engagements, likes, comments, shares, clicks
         ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (channel_id, metric_date) DO NOTHING`,
        [ch.id, wsPrimary, dateStr, followers, total.impressions, reach, engagements, total.likes, comments, shares, clicks]
      );
    }
  }

  // Record a simulated worker heartbeat so health UI looks accurate in demo mode
  await db.query(
    `INSERT INTO worker_heartbeats (worker_id, last_seen_at, processed_count)
     VALUES ('worker-local-demo', NOW(), 12)
     ON CONFLICT (worker_id) DO NOTHING`
  );
}
