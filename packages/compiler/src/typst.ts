import type { StaticEdition } from './editions.ts'

function literal(value: string): string {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(value)) {
    throw new Error('Unsupported character in print edition')
  }
  return JSON.stringify(value.replace(/\r\n?/g, '\n'))
}

export function renderTypst(edition: StaticEdition): string {
  const { title, author, locale, chapters } = edition
  const lang = locale.split('-')[0]?.toLowerCase()
  if (!title.trim() || !chapters.length || !lang || !/^[a-z]{2,3}$/.test(lang)) throw new Error('Invalid print metadata')
  const lines = [
    `#set document(title: ${literal(title)}, author: ${literal(author)})`,
    '#set page("a5", margin: (inside: 20mm, outside: 16mm, top: 18mm, bottom: 21mm))',
    `#set text(lang: ${literal(lang)}, size: 11pt)`,
    '#set par(justify: true, leading: 0.65em, first-line-indent: 1.25em, spacing: 0.65em)',
    '#align(center + horizon)[',
    `  #text(size: 22pt, weight: "bold", ${literal(title)})`,
  ]
  if (author.trim()) lines.push('  #v(1.5em)', `  #text(size: 13pt, ${literal(author)})`)
  lines.push(']', '#pagebreak()', '#set page(numbering: "1")', '#counter(page).update(1)')
  for (const [index, chapter] of chapters.entries()) {
    if (!chapter.paragraphs.some(text => text.trim())) throw new Error('Empty print chapter')
    if (index) lines.push('#pagebreak()')
    const heading = (lang === 'ru' ? 'Глава ' : 'Chapter ') + (index + 1)
    lines.push(`#heading(level: 1, ${literal(heading)})`, '')
    for (const paragraph of chapter.paragraphs) lines.push(`#text(${literal(paragraph)})`, '')
  }
  return lines.join('\n')
}
