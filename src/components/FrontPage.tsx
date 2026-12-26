import type { StaticImageData } from 'next/image';
import Link from 'next/link';
import { OPEN_TO_EVERYONE, type ProviderId } from '@/shared/contracts';
import { AppIcon } from './brand/app-icon';
import { ProviderIcon } from './ProviderBadge';
import calendarShot from './front/calendar.webp';
import composerShot from './front/composer.webp';
import storyShot from './front/story.webp';
import timesShot from './front/times.webp';

const PLATFORMS: Array<{ id: ProviderId; name: string; posts: string }> = [
  { id: 'bluesky', name: 'Bluesky', posts: 'Posts and threads, photos, video' },
  { id: 'instagram-standalone', name: 'Instagram', posts: 'Posts, carousels, Reels, Stories' },
  { id: 'tiktok', name: 'TikTok', posts: 'Videos, sent to your TikTok inbox to finish' },
  { id: 'youtube', name: 'YouTube', posts: 'Videos and Shorts, with tags and thumbnails' },
  { id: 'x', name: 'X', posts: 'Posts and threads, photos, video' },
  { id: 'linkedin', name: 'LinkedIn', posts: 'Text, photos, video' },
  { id: 'threads', name: 'Threads', posts: 'Posts, carousels, video' },
  { id: 'facebook', name: 'Facebook Pages', posts: 'Posts, photos, video, Reels' },
];

const ALSO: Array<[title: string, text: string]> = [
  ['A month from one spreadsheet', 'Upload up to 200 posts as a CSV. Every row is checked, and mistakes are shown before anything is scheduled.'],
  ['Numbers for each post', 'Views, likes, comments and shares side by side, wherever the platform makes them available.'],
  ['Approval before it goes out', 'Invite your team, choose who can publish, and review posts before they are scheduled.'],
  ['Told when something fails', 'If a platform refuses a post or a login is about to end, you see it at the top of the page with the reason.'],
];

function Shot({ image, alt, className = '', eager = false }: { image: StaticImageData; alt: string; className?: string; eager?: boolean }) {
  return (
    <img
      src={image.src}
      width={image.width}
      height={image.height}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      className={`h-auto w-full ${className}`}
    />
  );
}

const primary =
  'inline-flex items-center justify-center rounded-lg bg-[#a1ff80] px-5 py-3 text-sm font-semibold text-[#063e2c] transition-colors hover:bg-[#bcffa4] focus-visible:outline-[#a1ff80]';

export function FrontPage({ invitationOnly = false }: { invitationOnly?: boolean }) {
  const start = invitationOnly ? { href: '/login', text: 'Sign in' } : { href: '/login?create', text: 'Create an account' };
  return (
    <div className="bg-white text-[#141413]">
      <header className="bg-[#063e2c] text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
          <span className="flex items-center gap-2.5 text-[15px] font-semibold">
            <AppIcon size={32} />
            Ownvero Social
          </span>
          <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-white/10 focus-visible:outline-[#a1ff80]">
            Sign in
          </Link>
        </div>
      </header>

      <main>
        <section className="overflow-hidden bg-[#063e2c] text-white">
          <div className="mx-auto max-w-6xl px-5 pt-12 sm:px-8 sm:pt-20">
            <h1 className="max-w-3xl text-[2.6rem] leading-[1.05] font-bold text-balance sm:text-6xl">
              One calendar for every place you post.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-[#d3e6dd] sm:text-lg">
              Write a post, adjust it for each platform, see how it will look, and choose when it goes out. Ownvero Social
              publishes it for you.
            </p>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#d3e6dd]">
              <strong className="font-semibold text-white">Bluesky is open now.</strong> Instagram, TikTok, YouTube, X,
              LinkedIn, Threads and Facebook are coming soon.
            </p>
            <div className="mt-8">
              <Link href={start.href} className={primary}>
                {start.text}
              </Link>
              {invitationOnly && <p className="mt-3 text-sm text-[#d3e6dd]">New accounts are by invitation.</p>}
            </div>
            <div className="mt-14 h-64 overflow-hidden rounded-t-2xl border border-b-0 border-white/15 sm:h-[30rem]">
              <Shot
                eager
                image={calendarShot}
                alt="The month calendar in Ownvero Social, with a picture, status and platform logos on each scheduled post"
                className="max-w-none max-sm:-ml-[8.6rem] max-sm:w-[52rem]"
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="platforms" className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
          <h2 id="platforms" className="max-w-xl text-3xl font-bold text-balance sm:text-4xl">
            Bluesky today, seven more coming soon
          </h2>
          <ul className="mt-10 grid gap-x-12 sm:grid-cols-2">
            {PLATFORMS.map((p) => (
              <li key={p.id} className="flex items-start gap-4 border-t border-[#e5e4de] py-4">
                <ProviderIcon provider={p.id} className="mt-0.5 h-5 w-5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{p.name}</span>
                  <span className="block text-sm text-[#4a4a46]">{p.posts}</span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                    OPEN_TO_EVERYONE.has(p.id) ? 'bg-[#a1ff80] text-[#063e2c]' : 'bg-[#f0efe8] text-[#4a4a46]'
                  }`}
                >
                  {OPEN_TO_EVERYONE.has(p.id) ? 'Available now' : 'Coming soon'}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="forms" className="bg-[#f8f7f2]">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-[5fr_7fr] lg:gap-16">
            <div>
              <h2 id="forms" className="text-3xl font-bold text-balance sm:text-4xl">
                A YouTube video is not an Instagram post
              </h2>
              <p className="mt-5 leading-relaxed text-[#4a4a46]">
                So they do not share a form. YouTube asks for a title, tags, a thumbnail and who can watch. Instagram asks
                for a caption, a cover and collaborators. Pick a platform and you only see what it can use, with a preview
                beside it.
              </p>
              <p className="mt-3 text-sm text-[#4a4a46]">YouTube and Instagram are coming soon.</p>
            </div>
            <Shot
              image={composerShot}
              alt="The form for a YouTube video, with title, description and tags on the left and a preview on the right"
              className="rounded-xl border border-[#d4d3cb]"
            />
          </div>
        </section>

        <section aria-labelledby="tools" className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
          <h2 id="tools" className="sr-only">
            Stories and best times
          </h2>
          <div className="grid gap-14 lg:grid-cols-[7fr_5fr] lg:gap-16">
            <div>
              <Shot
                image={storyShot}
                alt="The Story editor, with text and stickers placed on a photo"
                className="rounded-xl border border-[#d4d3cb]"
              />
              <h3 className="mt-6 text-xl font-bold">Finish the Story here</h3>
              <p className="mt-2 max-w-md leading-relaxed text-[#4a4a46]">
                Add text, stickers and your own pictures to a photo, drag them into place, and schedule it with the rest
                of your week. Coming soon with Instagram.
              </p>
            </div>
            <div className="lg:pt-28">
              <Shot
                image={timesShot}
                alt="Three suggested times shown under the date field"
                className="rounded-xl border border-[#d4d3cb]"
              />
              <h3 className="mt-6 text-xl font-bold">Times that suit your audience</h3>
              <p className="mt-2 leading-relaxed text-[#4a4a46]">
                Suggestions start from published research, then switch to how your own posts have done once there are
                enough of them.
              </p>
            </div>
          </div>

          <dl className="mt-20 grid gap-x-12 gap-y-8 border-t border-[#e5e4de] pt-10 sm:grid-cols-2">
            {ALSO.map(([title, text]) => (
              <div key={title}>
                <dt className="font-semibold">{title}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-[#4a4a46]">{text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="bg-[#063e2c] text-white">
        <div className="mx-auto max-w-6xl px-5 pt-16 pb-8 sm:px-8 sm:pt-20">
          <h2 className="max-w-lg text-3xl font-bold text-balance sm:text-4xl">Put next week on the calendar.</h2>
          <Link href={start.href} className={`mt-7 ${primary}`}>
            {start.text}
          </Link>
          <nav aria-label="Legal" className="mt-16 flex flex-wrap gap-x-6 gap-y-2 border-t border-white/15 pt-6 text-sm text-[#d3e6dd]">
            <Link href="/privacy" className="hover:text-white hover:underline">Privacy</Link>
            <Link href="/terms" className="hover:text-white hover:underline">Terms</Link>
            <Link href="/data-deletion" className="hover:text-white hover:underline">Data deletion</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
