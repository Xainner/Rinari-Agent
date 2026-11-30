// «Usar este equipo desde fuera»: archivos por rangos y subidas (D4).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { HostFileError, HostFiles, safeUploadName } from './hostFiles'

const roots: string[] = []

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'rinari-hostfiles-'))
  roots.push(root)
  const file = join(root, 'informe.bin')
  const content = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251))
  writeFileSync(file, content)
  const files = new HostFiles({
    uploadsDir: join(root, 'uploads'),
    resolve: async (_kind, params) => {
      if (params.uri === 'artifact://missing') return { path: join(root, 'nope.bin') }
      if (params.uri === 'artifact://folder') return { path: root }
      return { path: file, name: 'informe.bin', mime: 'application/octet-stream' }
    },
  })
  return { root, file, content, files }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('HostFiles, reading by ranges', () => {
  it('reads what is asked and sends the sha256 with the last piece of a full read', async () => {
    const { content, files } = setup()
    const opened = await files.open('artifact', { uri: 'artifact://report' })
    expect(opened).toMatchObject({ size: content.length, name: 'informe.bin', mime: 'application/octet-stream' })
    const pieces: Buffer[] = []
    let digest: string | undefined
    for (let offset = 0; offset < content.length; offset += 128 * 1024) {
      const answer = await files.read(opened.handle, offset, 128 * 1024)
      pieces.push(Buffer.from(answer.data, 'base64'))
      digest = answer.sha256
    }
    expect(Buffer.concat(pieces).equals(content)).toBe(true)
    expect(digest).toBe(createHash('sha256').update(content).digest('hex'))
    await files.close(opened.handle)
    await expect(files.read(opened.handle, 0, 10)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('a partial read does not claim a hash', async () => {
    const { content, files } = setup()
    const opened = await files.open('workspace', { session_id: 's1', path: 'informe.bin' })
    const tail = await files.read(opened.handle, content.length - 10, 10)
    expect(Buffer.from(tail.data, 'base64').equals(content.subarray(content.length - 10))).toBe(true)
    expect(tail.sha256).toBeUndefined()
    await files.close(opened.handle)
  })

  it('fails with FILE_CHANGED when the file changes halfway', async () => {
    const { file, files } = setup()
    const opened = await files.open('artifact', { uri: 'artifact://report' })
    await files.read(opened.handle, 0, 1000)
    writeFileSync(file, 'otro contenido')
    await expect(files.read(opened.handle, 1000, 1000)).rejects.toMatchObject({ code: 'FILE_CHANGED' })
    await files.close(opened.handle)
  })

  it('refuses folders, missing files and unknown kinds', async () => {
    const { files } = setup()
    await expect(files.open('artifact', { uri: 'artifact://missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(files.open('artifact', { uri: 'artifact://folder' })).rejects.toMatchObject({ code: 'NOT_A_FILE' })
    await expect(files.open('etc', {})).rejects.toBeInstanceOf(HostFileError)
  })
})

describe('HostFiles, uploads', () => {
  it('saves an upload in the uploads folder and returns its path', async () => {
    const { root, files } = setup()
    const handle = await files.beginUpload('../../nota:secreta.txt')
    await files.chunk(handle, Buffer.from('hola ').toString('base64'))
    await files.chunk(handle, Buffer.from('mundo').toString('base64'))
    const done = await files.endUpload(handle)
    expect(done.name).toBe('nota_secreta.txt')
    expect(done.path.startsWith(join(root, 'uploads'))).toBe(true)
    expect(readFileSync(done.path, 'utf8')).toBe('hola mundo')
  })

  it('an aborted upload leaves nothing behind', async () => {
    const { root, files } = setup()
    const handle = await files.beginUpload('a.txt')
    await files.chunk(handle, Buffer.from('x').toString('base64'))
    await files.abortUpload(handle)
    expect(readdirSync(join(root, 'uploads'))).toEqual([])
    await expect(files.endUpload(handle)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('cleans up what is older than a day', async () => {
    const { root, files } = setup()
    const old = join(root, 'uploads', 'old')
    const fresh = join(root, 'uploads', 'fresh')
    mkdirSync(old, { recursive: true })
    mkdirSync(fresh, { recursive: true })
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
    utimesSync(old, twoDaysAgo, twoDaysAgo)
    expect(await files.cleanup()).toBe(1)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
  })

  it('never lets a name pick a folder', () => {
    expect(safeUploadName('C:\\Users\\x\\a.txt')).toBe('a.txt')
    expect(safeUploadName('...')).toBe('archivo')
    expect(safeUploadName(undefined)).toBe('archivo')
  })
})
