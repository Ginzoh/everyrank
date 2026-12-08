import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, ShieldAlert } from 'lucide-react'

export const metadata: Metadata = {
  title: 'Content Guidelines & Disclaimer',
  description:
    'Community content rules, prohibited content, and user-generated content disclaimer for EveryRank.',
}

export default function GuidelinesPage() {
  const contactEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim()
  return (
    <div className="wrap page-pad guidelines stack">
      <div>
        <Link href="/" className="text-btn">
          <ArrowLeft size={15} />
          Back to Explore
        </Link>
      </div>
      <div className="page-intro">
        <div className="eyebrow">
          <ShieldAlert />
          Community Rules
        </div>
        <h1>Content Guidelines &amp; Disclaimer</h1>
        <p className="muted">
          EveryRank is a community tool for ranking anything from music and
          anime to games and movies. To keep the platform safe and legal for
          everyone, all published lists and uploaded media must follow these
          rules.
        </p>
      </div>

      <section className="panel stack">
        <h2>Prohibited Content</h2>
        <p className="muted">
          We do not allow or condone rankings, images, or external links that
          contain or promote:
        </p>
        <ul className="guideline-list">
          <li>
            <strong>Illegal content:</strong> Anything unlawful under applicable
            local or international law, including content promoting violence,
            self-harm, or illegal acts.
          </li>
          <li>
            <strong>NSFW / R18 material:</strong> Sexually explicit imagery,
            pornography, adult/R18 content, or graphic gore.
          </li>
          <li>
            <strong>Harassment &amp; hate speech:</strong> Hate speech,
            slurs, targeted harassment, doxxing, or non-consensual rankings of
            private individuals.
          </li>
          <li>
            <strong>Impersonation, spam &amp; malware:</strong> Malicious links,
            phishing URLs, automated spam, or abusive uploads.
          </li>
        </ul>
      </section>

      <section className="panel stack">
        <h2>User-Generated Content Disclaimer</h2>
        <p className="muted">
          Rankers, item titles, uploaded images, links, and published results on
          EveryRank are submitted directly by users. They represent the views
          and choices of their creators—not EveryRank—and we do not endorse or
          verify third-party links or external media.
        </p>
        <p className="muted">
          All trademarks, character art, game covers, and audio previews fetched
          through public APIs remain the property of their respective owners.
        </p>
      </section>

      <section className="panel stack">
        <h2>Moderation &amp; Removal</h2>
        <p className="muted">
          Public or unlisted rankers and uploaded files that violate these
          guidelines may be removed at any time without notice.
          {contactEmail && (
            <>
              {' '}
              To report violating content or request a takedown, contact{' '}
              <a className="accent" href={`mailto:${contactEmail}`}>
                {contactEmail}
              </a>
              .
            </>
          )}
        </p>
      </section>
    </div>
  )
}
