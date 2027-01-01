import Image from 'next/image'
import PageShell from '@/components/PageShell'
import Callout from '@/components/ui/Callout'
import { getBook } from '@/lib/content'
import { pageMeta } from '@/lib/seo'

export async function generateMetadata() {
  const book = await getBook()
  return {
    ...pageMeta({
      title: book.title,
      description: `${book.author}. ${book.forthcoming}. ${book.signature}`,
      path: '/book',
    }),
    title: { absolute: book.title },
  }
}

/** One row of the page: the heading on the left, its copy on the right. */
function Row({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="section">
      <div className="shell grid gap-x-16 gap-y-6 lg:grid-cols-12">
        <h2 id={id} className="text-heading text-fg lg:col-span-4">
          {title}
        </h2>
        <div className="lg:col-span-8">{children}</div>
      </div>
    </section>
  )
}

export default async function BookPage() {
  const book = await getBook()
  const [name, subtitle] = book.title.split(': ')

  return (
    <PageShell>
      <section aria-labelledby="book-title" className="grid-bg page-top">
        <div className="shell grid items-center gap-x-16 gap-y-10 pb-section md:grid-cols-12">
          <div className="md:col-span-7">
            <p className="eyebrow">{book.forthcoming}</p>
            <h1 id="book-title" className="mt-5 text-title text-fg">
              {name}: <span className="mt-4 block text-heading text-muted">{subtitle}</span>
            </h1>
            <p className="mt-6 text-subhead text-fg">{book.author}</p>
            {/* One sentence to a line, as on the back cover. */}
            <p className="mt-6 text-lead text-muted">
              {book.signature.split(/(?<=\.)\s/).map((sentence) => (
                <span key={sentence} className="block [text-wrap:balance]">
                  {sentence}{' '}
                </span>
              ))}
            </p>
          </div>
          <div className="md:col-span-5 md:justify-self-end">
            {/* Already compressed, so every host sends this same file and no image optimizer is needed. */}
            <Image
              src={book.cover.src}
              width={book.cover.width}
              height={book.cover.height}
              alt={book.cover.alt}
              unoptimized
              priority
              className="h-auto w-full max-w-72 lg:max-w-sm"
            />
          </div>
        </div>
      </section>

      <Row id="about-title" title="About the book">
        <div className="space-y-5 text-body text-muted [text-wrap:pretty]">
          {book.about.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
        <div className="mt-10">
          <Callout title="Introduction">{book.introduction}</Callout>
        </div>
      </Row>

      <Row id="contents-title" title="Contents">
        <div className="space-y-12">
          {book.parts.map((part) => (
            <div key={part.title}>
              <h3 className="text-subhead text-fg">{part.title}</h3>
              <ol className="mt-4 border-b border-line">
                {part.chapters.map((chapter) => (
                  <li key={chapter.number} className="flex items-baseline gap-5 border-t border-line py-3">
                    <span className="w-8 shrink-0 font-mono text-sm text-subtle">{chapter.number}</span>{' '}
                    <span className="text-body text-soft">{chapter.title}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          <div>
            <h3 className="text-subhead text-fg">Back matter</h3>
            <ul className="mt-4 border-b border-line">
              {book.backMatter.map((item) => (
                <li key={item.title} className="border-t border-line py-3 text-body text-soft">
                  {item.title}
                  {item.planned ? <span className="text-subtle"> (planned)</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Row>

      <Row id="author-title" title="About the author">
        <p className="text-subhead text-fg">{book.author}</p>
        <p className="mt-2 text-body text-muted [text-wrap:balance]">{book.aboutAuthor}</p>
      </Row>

      <Row id="closing-title" title={book.closing.heading}>
        <div className="space-y-5 text-lead text-muted">
          {book.closing.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </Row>
    </PageShell>
  )
}
