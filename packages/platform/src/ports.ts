import type { PackHeader } from '@gbe/crypto'
import type { LicenseKind, SaveFile, SignedManifest, TimeState } from '@gbe/format'

export interface PersistenceResult {
  persisted: boolean
  supported: boolean
}

export interface StorageEstimateInfo {
  usage: number | null
  quota: number | null
}

export interface StoragePort {
  loadSave(bookId: string): Promise<SaveFile | null>
  writeSave(save: SaveFile): Promise<void>
  deleteSave(bookId: string): Promise<void>
  deleteLog(bookId: string): Promise<void>
  requestPersistence(): Promise<PersistenceResult>
  exportReminderDue?(bookId: string, lastOpenedAt: number, now: number): boolean
  deferExportReminder?(bookId: string, now: number): void
  estimate?(): Promise<StorageEstimateInfo | null>
}

export interface PackPort {
  getManifest(): Promise<SignedManifest>
  getPack(packId: string): Promise<Uint8Array>
  hasPack(packId: string): Promise<boolean>
  cachePack?(packId: string, bytes: Uint8Array): Promise<void>
}

export interface LicenseUnlockResult {
  unlocked: boolean
  error?: string
}

export interface LicensePort {
  readonly kind: LicenseKind
  isUnlocked(): Promise<boolean>
  unlock(input?: string): Promise<LicenseUnlockResult>
  restore?(): Promise<LicenseUnlockResult>
}

export interface KeyPort<TKey = unknown> {
  loadEditionKey(): Promise<TKey | null>
  storeEditionKey(key: TKey): Promise<void>
  clearEditionKey(): Promise<void>
}

export interface DeriveKeyInput {
  material: Uint8Array
  salt: Uint8Array
  info: Uint8Array
  iterations?: number
}

export interface CryptoPort<TKey = unknown> {
  decrypt(ciphertext: Uint8Array, header: PackHeader, key: TKey): Promise<Uint8Array>
  inflate(bytes: Uint8Array): Promise<Uint8Array>
  deriveKey(input: DeriveKeyInput): Promise<TKey>
}

export interface SharePayload {
  title?: string
  text: string
  url?: string
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unavailable'

export interface SharePort {
  canShare(): boolean
  shareText(payload: SharePayload): Promise<ShareOutcome>
  copyText(text: string): Promise<boolean>
}

export interface HapticsPort {
  pulse(patternMs: number | readonly number[]): Promise<void>
  isSupported(): boolean
}

export type AudioSessionHandler = () => void

export interface AudioSessionPort {
  onInterrupt(handler: AudioSessionHandler): () => void
  onResume(handler: AudioSessionHandler): () => void
  dispose(): void
}

export interface ClockPort {
  nowMs(): number
  getTimeState(): TimeState
}

export interface SaveExportResult {
  filename: string
  content: string
  byteLength: number
}

export interface SaveImportResult<T = SaveFile> {
  save: T | null
  errors: string[]
}
