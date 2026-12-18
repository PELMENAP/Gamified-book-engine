import { formatPosition } from './errors.ts'

export type YamlErrorCode =
  | 'yaml-syntax'
  | 'invalid-type'
  | 'missing-field'
  | 'unknown-field'
  | 'invalid-format'
  | 'invalid-value'
  | 'invalid-id'
  | 'duplicate-id'
  | 'missing-locale'
  | 'missing-reference'
  | 'self-exclude'
  | 'asymmetric-exclude'
  | 'sense-target'
  | 'monotonic-limit'
  | 'id-mismatch'

export interface YamlError {
  code: YamlErrorCode
  file: string
  line: number
  col: number
  path: string
  message: string
}

export interface YamlValidationResult<T> {
  value: T | null
  errors: YamlError[]
}

export function formatYamlError(error: YamlError): string {
  const position = formatPosition({ file: error.file, line: error.line, col: error.col })
  const subject = error.path === '' ? '' : `${error.path}: `
  return `${position}: [${error.code}] ${subject}${error.message}`
}
