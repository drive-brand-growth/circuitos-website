import type { SiteId } from '@/lib/scholar/types'

/*
 * Avatar for the Scholar. Inline SVG, drawn in the site's ink color.
 * dbg: an open book with a small spark. circuit: a ring with three nodes.
 * The spark and the lead node breathe slowly. Motion stops when the visitor
 * asks for reduced motion.
 */
const CSS = `
.scholar-avatar-live { transform-box: fill-box; transform-origin: center; animation: scholar-avatar-breathe 3.6s ease-in-out infinite; }
@keyframes scholar-avatar-breathe { 0%, 100% { opacity: 0.55; transform: scale(0.9); } 50% { opacity: 1; transform: scale(1.12); } }
@media (prefers-reduced-motion: reduce) { .scholar-avatar-live { animation: none; opacity: 1; } }
`

type Props = { site: SiteId; size?: number; className?: string }

export default function ScholarAvatar({ site, size = 32, className = '' }: Props) {
  return (
    <svg
      data-scholar-avatar={site}
      className={`block shrink-0 ${className}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <style>{CSS}</style>
      <circle cx="16" cy="16" r="15" stroke="currentColor" strokeWidth="1.5" />
      {site === 'circuit' ? (
        <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M22.4 20.6A8 8 0 1 1 22.4 11.4" />
          <path d="M21.6 19.2L23.4 12.8" />
          <circle cx="23.6" cy="11.4" r="1.9" fill="currentColor" className="scholar-avatar-live" />
          <circle cx="23.6" cy="20.6" r="1.9" />
          <circle cx="16" cy="16" r="1.4" fill="currentColor" stroke="none" />
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 13.2C14 11.8 11.4 11.4 8.8 11.8V21.4C11.4 21 14 21.4 16 22.8" />
          <path d="M16 13.2C18 11.8 20.6 11.4 23.2 11.8V21.4C20.6 21 18 21.4 16 22.8" />
          <path d="M16 13.2V22.8" />
          <circle cx="16" cy="8" r="1.7" fill="currentColor" stroke="none" className="scholar-avatar-live" />
        </g>
      )}
    </svg>
  )
}
