const MONEY = new Intl.NumberFormat('ru-RU')
const DAY = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const PLURALS = new Intl.PluralRules('ru-RU')

export type Forms = readonly [one: string, few: string, many: string]

export const CHAPTERS: Forms = ['глава', 'главы', 'глав']
export const PARTS: Forms = ['часть', 'части', 'частей']
export const CARDS: Forms = ['карта', 'карты', 'карт']
export const BOOKS: Forms = ['книга', 'книги', 'книг']

export function money(amount: number, currency: string): string {
  return `${MONEY.format(amount)}\u00a0${currency}`
}

export function signedMoney(amount: number, currency: string): string {
  return `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${money(Math.abs(amount), currency)}`
}

export function day(time: number): string {
  return DAY.format(time)
}

export function count(value: number, [one, few, many]: Forms): string {
  const rule = PLURALS.select(value)
  return `${value}\u00a0${rule === 'one' ? one : rule === 'few' ? few : many}`
}
