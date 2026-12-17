import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createRemoteFiles, dispositionName, kindOf, uploadLocalPaths } from './remoteFiles'

const remote = { id: 'srv', server: 'https://rinari.example.com', token: 'tok' }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rinari-remote-files-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('dispositionName', () => {
  it('prefers the UTF-8 name and falls back to the plain one', () => {
    expect(dispositionName(`attachment; filename="informe.pdf"; filename*=UTF-8''informe%20a%C3%B1o.pdf`)).toBe('informe año.pdf')
    expect(dispositionName('inline; filename="foto.png"')).toBe('foto.png')
    expect(dispositionName('inline; filename=foto.png')).toBe('foto.png')
    expect(dispositionName(null)).toBeNull()
    expect(dispositionName('inline')).toBeNull()
  })
})

describe('kindOf', () => {
  it('maps the type the server sends', () => {
    expect(kindOf('image/png', 'a.png')).toBe('image')
    expect(kindOf('video/mp4', 'a.mp4')).toBe('video')
    expect(kindOf('audio/mpeg', 'a.mp3')).toBe('audio')
    expect(kindOf('application/pdf', 'a')).toBe('pdf')
    expect(kindOf('application/octet-stream', 'a.PDF')).toBe('pdf')
    expect(kindOf('text/plain; charset=utf-8', 'a.txt')).toBe('text')
    expect(kindOf('application/zip', 'a.zip')).toBe('binary')
  })
})

describe('createRemoteFiles', () => {
  it('downloads an artifact into the cache with the server name', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response('hola', {
        headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `inline; filename*=UTF-8''nota%C3%B1.txt` },
      }),
    )
    const files = createRemoteFiles({ cacheDir: dir, fetch: fetchImpl as unknown as typeof fetch })
    const file = await files.download(remote, { session_id: 's1', path: 'artifact://abc/nota.txt' })

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.pathname).toBe('/remote/v1/files/artifact')
    expect(url.searchParams.get('uri')).toBe('artifact://abc/nota.txt')
    expect(init.headers).toEqual({ authorization: 'Bearer tok' })
    expect(file).toMatchObject({ name: 'notañ.txt', size: 4, kind: 'text', mime: 'text/plain' })
    expect(readFileSync(file.path, 'utf8')).toBe('hola')
    expect(file.path.startsWith(dir)).toBe(true)
  })

  it('asks for workspace files by session and path, and never escapes the cache', async () => {
    const fetchImpl = vi.fn(async () => new Response('x', { headers: { 'content-disposition': 'attachment; filename="../../evil.sh"' } }))
    const files = createRemoteFiles({ cacheDir: dir, fetch: fetchImpl as unknown as typeof fetch })
    const file = await files.download(remote, { session_id: 's1', path: 'src/app.py', turn_id: 't9' })
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL]
    expect(url.pathname).toBe('/remote/v1/files/workspace')
    expect(Object.fromEntries(url.searchParams)).toEqual({ session_id: 's1', path: 'src/app.py', turn_id: 't9' })
    expect(file.name).toBe('evil.sh')
    expect(file.path.startsWith(dir)).toBe(true)
  })

  it('passes the server error code through', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'REMOTE_FORBIDDEN', message: 'no' } }), { status: 403 }))
    const files = createRemoteFiles({ cacheDir: dir, fetch: fetchImpl as unknown as typeof fetch })
    await expect(files.download(remote, { session_id: 's1', path: '/etc/passwd' })).rejects.toMatchObject({ code: 'REMOTE_FORBIDDEN' })
    expect(readdirSync(dir)).toEqual([])
  })

  it('uploads a local file once and returns its server path', async () => {
    const local = join(dir, 'foto.png')
    writeFileSync(local, 'png-bytes')
    const fetchImpl = vi.fn(async (_url: URL, init: RequestInit) => {
      expect(await new Response(init.body as ConstructorParameters<typeof Response>[0]).text()).toBe('png-bytes')
      return new Response(JSON.stringify({ path: '/srv/state/uploads/dev/foto.png' }))
    })
    const files = createRemoteFiles({ cacheDir: dir, fetch: fetchImpl as unknown as typeof fetch })
    expect(await files.upload(remote, local)).toBe('/srv/state/uploads/dev/foto.png')
    expect(await files.upload(remote, local)).toBe('/srv/state/uploads/dev/foto.png')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url.pathname).toBe('/remote/v1/uploads')
    expect(url.searchParams.get('name')).toBe('foto.png')
    expect(init.method).toBe('POST')
  })

  it('refuses to upload a folder of this computer', async () => {
    const files = createRemoteFiles({ cacheDir: dir, fetch: vi.fn() as unknown as typeof fetch })
    await expect(files.upload(remote, dir)).rejects.toMatchObject({ code: 'REMOTE_LOCAL_FOLDER' })
  })
})

describe('uploadLocalPaths', () => {
  it('uploads only absolute paths that exist here', async () => {
    const local = join(dir, 'doc.pdf')
    writeFileSync(local, 'pdf')
    const upload = vi.fn(async (path: string) => `/srv/${path.length}`)
    const params = {
      session_id: 's1',
      attachments: [{ path: local, name: 'doc.pdf' }, { path: 'relative/in/server.txt' }, { path: '/srv/already/there.txt' }, null],
    }
    const out = await uploadLocalPaths('turn.start', params, upload)
    expect(out.attachments).toEqual([
      { path: `/srv/${local.length}`, name: 'doc.pdf' },
      { path: 'relative/in/server.txt' },
      { path: '/srv/already/there.txt' },
      null,
    ])
    expect(upload).toHaveBeenCalledTimes(1)
    expect(params.attachments[0]).toEqual({ path: local, name: 'doc.pdf' }) // sin mutar
  })

  it('handles soul imports and skill sources, and leaves other methods alone', async () => {
    const soulFolder = join(dir, 'alma')
    mkdirSync(soulFolder)
    const skill = join(dir, 'skill.zip')
    writeFileSync(skill, 'zip')
    const upload = vi.fn(async () => '/srv/up')
    expect((await uploadLocalPaths('soul.import', { paths: [soulFolder, '/srv/x'] }, upload)).paths).toEqual(['/srv/up', '/srv/x'])
    expect((await uploadLocalPaths('skill.job.start', { source: skill }, upload)).source).toBe('/srv/up')
    expect((await uploadLocalPaths('project.create', { paths: [skill], source: skill }, upload))).toEqual({ paths: [skill], source: skill })
  })

  it('a conversation in the server with a folder of this computer says it does not reach it (round 0.4.5)', async () => {
    const folder = join(dir, 'proyecto-local')
    mkdirSync(folder)
    const upload = vi.fn(async () => '/srv/up')
    await expect(uploadLocalPaths('session.create', { chat: true, cwd: folder }, upload)).rejects.toMatchObject({ code: 'REMOTE_LOCAL_FOLDER' })
    // A folder of the server (not here) goes as it is.
    expect(await uploadLocalPaths('session.create', { cwd: '/srv/proyectos/api' }, upload)).toEqual({ cwd: '/srv/proyectos/api' })
    expect(upload).not.toHaveBeenCalled()
  })

  it('uploads the package of a conversation that goes on in the server (E6b)', async () => {
    const pack = join(dir, 'exp_1.zip')
    writeFileSync(pack, 'zip')
    const upload = vi.fn(async () => '/srv/uploads/exp_1.zip')
    expect((await uploadLocalPaths('session.import', { path: pack }, upload)).path).toBe('/srv/uploads/exp_1.zip')
    // A path of the server already is left as it is.
    expect((await uploadLocalPaths('session.import', { path: '/srv/x.zip' }, upload)).path).toBe('/srv/x.zip')
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('with discard, drops the copy downloaded here once it is uploaded, and only that', async () => {
    const cache = join(dir, 'cache')
    const files = createRemoteFiles({ cacheDir: cache, fetch: vi.fn() as unknown as typeof fetch })
    const folder = join(cache, 'k1')
    mkdirSync(folder, { recursive: true })
    const pack = join(folder, 'exp_2.zip')
    writeFileSync(pack, 'zip')
    const upload = vi.fn(async () => '/srv/uploads/exp_2.zip')
    const out = await uploadLocalPaths('session.import', { path: pack, discard: true }, upload, (path) => files.discardDownload(path))
    expect(out).toEqual({ path: '/srv/uploads/exp_2.zip', discard: true })
    expect(existsSync(pack)).toBe(false)
    expect(existsSync(folder)).toBe(false)
    // A file of the owner, outside the cache, is never removed.
    const mine = join(dir, 'mio.zip')
    writeFileSync(mine, 'zip')
    await uploadLocalPaths('session.import', { path: mine, discard: true }, upload, (path) => files.discardDownload(path))
    expect(existsSync(mine)).toBe(true)
    expect(await files.discardDownload(join(cache, '..', 'mio.zip'))).toBe(false)
  })

  it('keeps a download out of the cache in its slot, replacing the one before, and only a download', async () => {
    const cache = join(dir, 'cache')
    const kept = join(dir, 'kept')
    const files = createRemoteFiles({ cacheDir: cache, keptDir: kept, fetch: vi.fn() as unknown as typeof fetch })
    const bring = (name: string, body: string) => {
      const folder = join(cache, name)
      mkdirSync(folder, { recursive: true })
      const path = join(folder, 'exp.zip')
      writeFileSync(path, body)
      return path
    }
    const first = bring('k1', 'old')
    expect(await files.keepDownload(first, 'presence-env-srv')).toEqual({ path: join(kept, 'presence-env-srv.zip'), size: 3 })
    expect(existsSync(first)).toBe(false)
    await files.keepDownload(bring('k2', 'newer'), 'presence-env-srv')
    expect(readFileSync(join(kept, 'presence-env-srv.zip'), 'utf8')).toBe('newer')
    expect(readdirSync(kept)).toEqual(['presence-env-srv.zip'])
    // A file of the owner, or a slot that is not a plain name, is refused.
    const mine = join(dir, 'mio.zip')
    writeFileSync(mine, 'zip')
    await expect(files.keepDownload(mine, 'presence-x')).rejects.toMatchObject({ code: 'NOT_DOWNLOADED' })
    await expect(files.keepDownload(bring('k3', 'x'), '../fuera')).rejects.toMatchObject({ code: 'BAD_SLOT' })
    expect(existsSync(mine)).toBe(true)
  })
})
