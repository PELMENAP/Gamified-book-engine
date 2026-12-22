import { createHash } from 'node:crypto'
import { epubArchive } from './archive.ts'
import type { StaticEdition } from './editions.ts'

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>'
const CONTAINER = `${DECLARATION}
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
const STYLE = `body { margin: 5%; line-height: 1.5; }
h1, h2 { line-height: 1.2; text-align: start; break-after: avoid; }
p { margin: 0; orphans: 2; widows: 2; }
p + p { text-indent: 1.25em; }
nav li { margin-block: 0.6em; }
a { text-decoration: underline; }
`

function xml(value: string): string {
  if (/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value)) {
    throw new Error('Unsupported XML character in static edition')
  }
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

function modified(): string {
  const epoch = process.env['SOURCE_DATE_EPOCH']
  if (epoch === undefined) return '1980-01-01T00:00:00Z'
  if (!/^\d{1,12}$/.test(epoch) || Number(epoch) > 253402300799) throw new Error('Invalid SOURCE_DATE_EPOCH')
  return new Date(Number(epoch) * 1000).toISOString().replace('.000Z', 'Z')
}

function xhtml(lang: string, title: string, body: string): string {
  return `${DECLARATION}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}">
  <head>
    <title>${xml(title)}</title>
    <link rel="stylesheet" type="text/css" href="book.css"/>
  </head>
  <body>
${body}
  </body>
</html>`
}

export function renderEpub(edition: StaticEdition): Uint8Array {
  const { bookId, contentVersion, title, author, locale, chapters } = edition
  if (!title.trim() || !chapters.length || !/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(locale)) {
    throw new Error('Invalid EPUB metadata')
  }
  const ru = /^ru(?:-|$)/i.test(locale)
  const contents = ru ? 'Содержание' : 'Contents'
  const files = new Map<string, string>()
  const items: string[] = []
  const spine: string[] = []
  const links: string[] = []
  const identifier = createHash('sha256').update(JSON.stringify([bookId, contentVersion, locale, title, author]))
  files.set('META-INF/container.xml', CONTAINER)
  files.set('EPUB/book.css', STYLE)
  for (const [index, chapter] of chapters.entries()) {
    if (!chapter.paragraphs.some(text => text.trim())) throw new Error('Empty EPUB chapter')
    identifier.update(JSON.stringify([chapter.id, chapter.paragraphs]))
    const id = 'chapter-' + (index + 1)
    const name = id + '.xhtml'
    const heading = (ru ? 'Глава ' : 'Chapter ') + (index + 1)
    items.push(`    <item id="${id}" href="${name}" media-type="application/xhtml+xml"/>`)
    spine.push(`    <itemref idref="${id}"/>`)
    links.push(`        <li><a href="${name}">${heading}</a></li>`)
    const text = chapter.paragraphs.map(paragraph => `      <p>${xml(paragraph)}</p>`).join('\n')
    files.set('EPUB/' + name, xhtml(locale, heading, `    <section epub:type="chapter" aria-labelledby="heading">
      <h1 id="heading">${heading}</h1>
${text}
    </section>`))
  }
  const byline = author.trim() ? `<p>${xml(author)}</p>` : ''
  files.set('EPUB/nav.xhtml', xhtml(locale, title, `    <header>
      <h1>${xml(title)}</h1>
      ${byline}
    </header>
    <nav epub:type="toc" id="toc" aria-labelledby="contents">
      <h2 id="contents">${contents}</h2>
      <ol>
${links.join('\n')}
      </ol>
    </nav>`))
  const creator = author.trim() ? `<dc:creator>${xml(author)}</dc:creator>` : ''
  files.set('EPUB/package.opf', `${DECLARATION}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${locale}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">gbe-${identifier.digest('hex')}</dc:identifier>
    <dc:title>${xml(title)}</dc:title>
    <dc:language>${locale}</dc:language>
    ${creator}
    <meta property="dcterms:modified">${modified()}</meta>
    <meta property="schema:accessMode">textual</meta>
    <meta property="schema:accessibilityFeature">tableOfContents</meta>
    <meta property="schema:accessibilityFeature">readingOrder</meta>
    <meta property="schema:accessibilityFeature">structuralNavigation</meta>
    <meta property="schema:accessibilityHazard">none</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="style" href="book.css" media-type="text/css"/>
${items.join('\n')}
  </manifest>
  <spine>
    <itemref idref="nav"/>
${spine.join('\n')}
  </spine>
</package>`)
  return epubArchive(files)
}
