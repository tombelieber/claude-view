import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

function createSchemaDb(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const file of ['001_init.sql', '002_indexes.sql']) {
    db.exec(fs.readFileSync(path.join(root, 'migrations', file), 'utf8'))
  }
  return db
}

test('share-worker migrations eliminate full-table scans on hourly cleanup and session-delete queries', (t) => {
  const db = createSchemaDb(t)
  const queries = [
    [
      'hourly rate_limits cleanup',
      'DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE window < ? ORDER BY window LIMIT ?)',
      [1000, 500],
    ],
    [
      'hourly pending shares cleanup',
      "SELECT token FROM shares WHERE status = 'pending' AND created_at < ? ORDER BY created_at ASC LIMIT 100",
      [1000],
    ],
    [
      'delete share by session',
      "SELECT token, user_id FROM shares WHERE session_id = ? AND user_id = ? AND status = 'ready'",
      ['sess-1', 'user-1'],
    ],
    [
      'list user shares',
      "SELECT token, session_id, title, size_bytes, created_at, view_count FROM shares WHERE user_id = ? AND status = 'ready' ORDER BY created_at DESC LIMIT 100",
      ['user-1'],
    ],
  ]

  for (const [label, sql, args] of queries) {
    const plan = db
      .prepare('EXPLAIN QUERY PLAN ' + sql)
      .all(...args)
      .map((row) => row.detail)
    for (const detail of plan) {
      assert.ok(
        !/\bSCAN\b/.test(detail),
        `${label} produced a SCAN:\nSQL: ${sql}\nPLAN: ${JSON.stringify(plan)}`,
      )
    }
  }
})

test('bounded rate_limits cleanup deletes strictly at most batchLimit expired rows per run', (t) => {
  const db = createSchemaDb(t)
  const ins = db.prepare('INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1)')
  for (let i = 0; i < 650; i++) {
    ins.run(`ip-${i}:read`, i < 600 ? 100 + i : 5000 + i)
  }
  db.prepare(
    'DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE window < ? ORDER BY window LIMIT ?)',
  ).run(2000, 500)
  const remainingExpired = db
    .prepare('SELECT COUNT(*) AS n FROM rate_limits WHERE window < 2000')
    .get().n
  const remainingFresh = db
    .prepare('SELECT COUNT(*) AS n FROM rate_limits WHERE window >= 2000')
    .get().n
  assert.equal(remainingExpired, 100)
  assert.equal(remainingFresh, 50)
})
