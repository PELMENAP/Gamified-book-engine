import { crc32 } from 'node:zlib'

const LOCAL = {
  signature: 0, version: 4, flags: 6, method: 8, time: 10, date: 12, crc: 14, size: 18, original: 22,
  name: 26, extra: 28, length: 30,
} as const
const CENTRAL = {
  signature: 0, creator: 4, version: 6, flags: 8, method: 10, time: 12, date: 14, crc: 16,
  size: 20, original: 24, name: 28, extra: 30, comment: 32, disk: 34, internal: 36, external: 38,
  offset: 42, length: 46,
} as const
const END = {
  signature: 0, disk: 4, directoryDisk: 6, countHere: 8, count: 10, size: 12, offset: 16, comment: 20, length: 22,
} as const
const LOCAL_SIGNATURE = 0x04034b50
const CENTRAL_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
const ZIP_VERSION = 20
const STORED = 0
const DOS_EPOCH = 0x0021
const UINT16_LIMIT = 0xffff
const UINT32_LIMIT = 0xffffffff
const MIME = 'application/epub+zip'

function describe(header: Buffer, fields: typeof LOCAL | typeof CENTRAL, name: Buffer, body: Buffer, checksum: number) {
  header.writeUInt16LE(ZIP_VERSION, fields.version)
  header.writeUInt16LE(STORED, fields.method)
  header.writeUInt16LE(DOS_EPOCH, fields.date)
  header.writeUInt32LE(checksum, fields.crc)
  header.writeUInt32LE(body.length, fields.size)
  header.writeUInt32LE(body.length, fields.original)
  header.writeUInt16LE(name.length, fields.name)
}

export function epubArchive(files: ReadonlyMap<string, string>): Uint8Array {
  const count = files.size + 1
  if (count >= UINT16_LIMIT || files.has('mimetype')) throw new Error('Invalid EPUB archive members')
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  let size = 0

  function add(path: string, value: string) {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(path) ||
        path.length >= UINT16_LIMIT) throw new Error('Invalid EPUB filename')
    const name = Buffer.from(path, 'ascii')
    const body = Buffer.from(value, 'utf8')
    const next = offset + LOCAL.length + name.length + body.length
    size += CENTRAL.length + name.length
    if (next + size + END.length >= UINT32_LIMIT) throw new Error('EPUB archive exceeds ZIP32')
    const checksum = crc32(body)
    const file = Buffer.alloc(LOCAL.length)
    file.writeUInt32LE(LOCAL_SIGNATURE, LOCAL.signature)
    describe(file, LOCAL, name, body, checksum)
    local.push(file, name, body)

    const record = Buffer.alloc(CENTRAL.length)
    record.writeUInt32LE(CENTRAL_SIGNATURE, CENTRAL.signature)
    record.writeUInt16LE(ZIP_VERSION, CENTRAL.creator)
    describe(record, CENTRAL, name, body, checksum)
    record.writeUInt32LE(offset, CENTRAL.offset)
    central.push(record, name)
    offset = next
  }

  add('mimetype', MIME)
  for (const [path, value] of files) add(path, value)
  const end = Buffer.alloc(END.length)
  end.writeUInt32LE(END_SIGNATURE, END.signature)
  end.writeUInt16LE(count, END.countHere)
  end.writeUInt16LE(count, END.count)
  end.writeUInt32LE(size, END.size)
  end.writeUInt32LE(offset, END.offset)
  return Buffer.concat([...local, ...central, end], offset + size + END.length)
}
