import { expect, it } from 'vitest'
import { pnpmCommand } from '../pnpm.ts'

const args = ['exec', 'cap', 'sync', 'android']

it.each(['C:/Program Files/pnpm.exe', '/usr/local/bin/pnpm'])('executes %s directly', path => {
  expect(pnpmCommand(path, args)).toEqual({ file: path, args })
})

it.each(['pnpm.cjs', 'pnpm.mjs', 'pnpm.js'])('passes %s to Node', path => {
  expect(pnpmCommand(path, args)).toEqual({ file: process.execPath, args: [path, ...args] })
})
