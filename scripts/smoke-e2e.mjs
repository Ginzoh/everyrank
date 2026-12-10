import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const host = '127.0.0.1'
const entryPoint = fileURLToPath(new URL('../.next/standalone/server.js', import.meta.url))

async function findFreePort() {
  const listener = createServer().listen(0, host)
  await once(listener, 'listening')
  const { port } = listener.address()
  const closed = once(listener, 'close')
  listener.close()
  await closed
  return port
}

async function stopServer(server, stopped) {
  server.kill('SIGTERM')
  const timeout = new AbortController()
  try {
    await Promise.race([
      stopped,
      delay(5_000, undefined, { signal: timeout.signal }).then(async () => {
        server.kill('SIGKILL')
        await stopped
      }),
    ])
  } finally {
    timeout.abort()
  }
}

async function waitForHealth(baseUrl, server, spawnError) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (spawnError()) throw spawnError()
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error('Standalone server exited before becoming healthy')
    }
    const response = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(1_000) })
      .catch(() => undefined)
    if (response) {
      assert.equal(response.status, 200, 'GET /api/health')
      assert.equal((await response.json()).status, 'ok')
      return
    }
    await delay(100)
  }
  throw new Error('Standalone server did not become healthy within 30 seconds')
}

async function runSmokeTest() {
  await access(entryPoint).catch(() => {
    throw new Error('Missing .next/standalone/server.js. Run yarn build before yarn test:smoke.')
  })
  const directory = await mkdtemp(join(tmpdir(), 'everyrank-smoke-'))
  let server
  let stopped
  try {
    const port = await findFreePort()
    const baseUrl = `http://${host}:${port}`
    server = spawn(process.execPath, [entryPoint], {
      stdio: 'inherit',
      env: {
        ...process.env,
        HOSTNAME: host,
        PORT: String(port),
        DATABASE_URL: pathToFileURL(join(directory, 'smoke.db')).href,
        UPLOADS_DIR: join(directory, 'uploads'),
        RESULT_TOKEN_SECRET: randomBytes(32).toString('hex'),
        DISABLE_RATE_LIMIT: '1',
        NEXT_TELEMETRY_DISABLED: '1',
      },
    })
    let spawnError
    stopped = new Promise((resolve) => {
      server.once('error', (error) => {
        spawnError = error
        resolve()
      })
      server.once('exit', resolve)
    })
    await waitForHealth(baseUrl, server, () => spawnError)

    async function request(path, status, { method = 'GET', body, headers = {} } = {}) {
      const response = await fetch(baseUrl + path, {
        method,
        headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      })
      assert.equal(response.status, status, `${method} ${path}`)
      return response
    }

    async function page(path, text) {
      const response = await request(path, 200)
      assert.match(response.headers.get('Content-Type') ?? '', /^text\/html\b/)
      assert.ok((await response.text()).includes(text), `GET ${path} should render ${text}`)
    }

    await page('/', 'EveryRank')
    await page('/create', 'Create a ranker')
    await page('/guidelines', 'Guidelines')

    const title = 'Standalone Smoke Ranker'
    const { list: { slug }, editToken } = await (await request('/api/lists', 201, {
      method: 'POST',
      body: { title, items: [{ title: 'Alpha' }, { title: 'Bravo' }] },
    })).json()
    assert.ok(slug && editToken, 'List creation returns a slug and edit token')

    await page('/r/' + slug, title)
    const cover = await request('/r/' + slug + '/cover', 200)
    assert.equal(cover.headers.get('Content-Type'), 'image/png')
    assert.equal(Buffer.from(await cover.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')

    const { items } = await (await request('/api/lists/' + slug, 200)).json()
    assert.equal(items.length, 2)
    const { id } = await (await request('/api/results', 201, {
      method: 'POST',
      body: {
        listSlug: slug,
        algorithm: 'ford_johnson',
        comparisonsCount: 1,
        rankedItems: items.map((item, index) => ({ rank: index + 1, itemIds: [item.id] })),
      },
    })).json()
    assert.ok(id, 'Result creation returns an ID')
    await page('/result/' + id, title)

    const { community } = await (await request('/api/lists/' + slug + '/community', 200)).json()
    assert.equal(community.totalResults, 1)
    assert.equal(community.entries[0].itemId, items[0].id)

    const deleted = await request('/api/lists/' + slug, 200, {
      method: 'DELETE',
      headers: { 'x-edit-token': editToken },
    })
    assert.deepEqual(await deleted.json(), { deleted: true })
    await (await request('/api/lists/' + slug, 404)).body?.cancel()
  } finally {
    try {
      if (server) await stopServer(server, stopped)
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

try {
  await runSmokeTest()
  console.log('Standalone smoke passed: 13 HTTP checks.')
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
