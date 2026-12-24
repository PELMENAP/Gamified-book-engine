import { execFileSync } from 'node:child_process'
import { extname } from 'node:path'

export function pnpmCommand(path: string, args: string[]) {
  return /^\.[cm]?js$/i.test(extname(path))
    ? { file: process.execPath, args: [path, ...args] }
    : { file: path, args }
}

export function runPnpm(path: string, args: string[], env = process.env) {
  const command = pnpmCommand(path, args)
  execFileSync(command.file, command.args, { cwd: import.meta.dirname, env, stdio: 'inherit', windowsHide: true })
}
