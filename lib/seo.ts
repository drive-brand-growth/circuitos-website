import type { Metadata } from 'next'
import type { BookContent } from '@/lib/content'
import { SITE_NAME, SITE_URL } from '@/lib/site'

type PageMetaInput = {
  title: string
  description: string
  path: string
  ogType?: 'website' | 'article'
  noindex?: boolean
}

export function pageMeta({ title, description, path, ogType = 'website', noindex = false }: PageMetaInput): Metadata {
  const url = `${SITE_URL}${path === '/' ? '' : path}`
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title: `${title} · ${SITE_NAME}`,
      description,
      url,
      type: ogType,
      siteName: SITE_NAME,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} · ${SITE_NAME}`,
      description,
    },
  }
}

export function publisherJsonLd(description?: string | null) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#publisher`,
    name: SITE_NAME,
    url: SITE_URL,
    description:
      description ||
      'The Circuit Method™ teaches written rules, honest odds, and proof of cause.',
  }
}

export function websiteJsonLd(name = SITE_NAME, description = 'The agent drafts. The rules decide. Written decisions. Honest odds. Proof of cause.') {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name,
    url: SITE_URL,
    description,
    inLanguage: 'en',
    publisher: { '@id': `${SITE_URL}/#publisher` },
  }
}

export function articleJsonLd(input: {
  headline: string
  description: string
  path: string
  datePublished: string
  dateModified: string
}) {
  const url = `${SITE_URL}${input.path}`
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: input.headline,
    description: input.description,
    datePublished: input.datePublished,
    dateModified: input.dateModified,
    mainEntityOfPage: url,
    url,
    author: { '@id': `${SITE_URL}/#publisher` },
    publisher: { '@id': `${SITE_URL}/#publisher` },
    image: `${SITE_URL}/opengraph-image`,
  }
}

/** Share and search metadata for /book. The cover is portrait, so the card is the small one. */
export function bookMeta(book: BookContent): Metadata {
  const description = `${book.author}. ${book.forthcoming}. ${book.signature}`
  const base = pageMeta({ title: book.title, description, path: '/book' })
  const { src: url, width, height, alt } = book.cover
  return {
    ...base,
    title: { absolute: book.title },
    authors: [{ name: book.author }],
    openGraph: {
      ...base.openGraph,
      type: 'book',
      locale: 'en_US',
      title: book.title,
      images: [{ url, width, height, alt, type: 'image/webp' }],
    },
    twitter: { card: 'summary', title: book.title, description, images: [{ url, alt }] },
  }
}

/**
 * Schema.org Book, from content/book.yaml only. The book is forthcoming, so its
 * status is stated as written there. No datePublished, ISBN, publisher, or offer
 * until the content file holds an approved one.
 */
export function bookJsonLd(book: BookContent) {
  const url = `${SITE_URL}/book`
  return {
    '@context': 'https://schema.org',
    '@type': 'Book',
    '@id': `${url}#book`,
    name: book.title,
    author: { '@type': 'Person', name: book.author },
    description: book.about.join(' '),
    creativeWorkStatus: book.forthcoming,
    inLanguage: 'en',
    image: `${SITE_URL}${book.cover.src}`,
    url,
    mainEntityOfPage: url,
  }
}

/** JSON for a script element. Escaping "<" keeps "</script>" in a value from ending it. */
export function jsonLdHtml(data: object) {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
