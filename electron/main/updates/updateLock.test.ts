import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { updateInProgress, updateLockPath } from './updateLock'

const dirs: string[] = []
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'rinari-update-lock-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

describe('an update in progress, seen from the app', () => {
  it('uses the same path as the installer for this app identity', () => {
    expect(updateLockPath('com.rinari.agent', 'C:\\Temp')).toBe(join('C:\\Temp', 'com.rinari.agent.update.lock'))
  })

  it('no lock file means no update', () => {
    expect(updateInProgress(join(scratch(), 'com.rinari.agent.update.lock'))).toBe(false)
  })

  it('a file left by an installer that died does not count', () => {
    const path = join(scratch(), 'com.rinari.agent.update.lock')
    writeFileSync(path, '')
    expect(updateInProgress(path)).toBe(false)
  })

  // The installer holds the file without sharing, as Rust's `share_mode(0)` does.
  it.skipIf(process.platform !== 'win32')('a file another process holds open means an update is running', async () => {
    const path = join(scratch(), 'com.rinari.agent.update.lock')
    const holder = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f = [System.IO.File]::Open('${path.replace(/'/g, "''")}', 'OpenOrCreate', 'ReadWrite', 'None'); Write-Output held; Start-Sleep -Seconds 30; $f.Close()`,
    ])
    try {
      await new Promise<void>((resolve, reject) => {
        holder.stdout.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('held')) resolve()
        })
        holder.on('error', reject)
        holder.on('exit', (code) => reject(new Error(`holder exited early: ${code}`)))
      })
      expect(updateInProgress(path)).toBe(true)
    } finally {
      // The folder is removed afterwards: wait until the holder lets go.
      const exited = holder.exitCode === null ? new Promise((resolve) => holder.once('exit', resolve)) : null
      holder.kill()
      await exited
    }
  }, 30_000)
})
