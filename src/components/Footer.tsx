import Link from 'next/link'

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <small className="muted">
          EveryRank · Rankers are user-created and not endorsed by EveryRank. No
          illegal or R18/NSFW content.
        </small>
        <Link className="footer-link" href="/guidelines">
          Content Guidelines &amp; Disclaimer
        </Link>
      </div>
    </footer>
  )
}
