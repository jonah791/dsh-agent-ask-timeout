/**
 * Offline acceptance for dsh-agent-ask-timeout (semantic.md §7: A1-A4, A6).
 *
 * A5 (scoped delivery on the real host chain) cannot be proven offline and is
 * deliberately absent here — see the semantic doc's open questions.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AskTimeoutError, raceWithTimeout } from '../lib/race.js'
import { apply } from '../lib/index.js'

const never = () => new Promise(() => {})

test('A1 金标准：人类先答 ⇒ 答案原样返回，超时构造器不被调用', async () => {
  const answer = { answers: [{ id: 'q', selected: ['yes'] }] }
  let timeoutFired = 0
  const got = await raceWithTimeout(Promise.resolve(answer), 1000, () => {
    timeoutFired += 1
    return new Error('不应触发')
  })
  assert.deepEqual(got, answer)
  assert.equal(timeoutFired, 0)
})

test('A2 尸体：无人回答 ⇒ 到点抛 AskTimeoutError（耗时贴近配置值）', async () => {
  const t0 = Date.now()
  await assert.rejects(
    () => raceWithTimeout(never(), 60, () => new AskTimeoutError(60)),
    (err) => {
      assert.equal(err.name, 'AskTimeoutError')
      assert.equal(err.timeoutMs, 60)
      assert.match(err.message, /未获回答/)
      return true
    },
  )
  const waited = Date.now() - t0
  assert.ok(waited >= 55, `不应早于配置值触发（实测 ${waited}ms）`)
  assert.ok(waited < 500, `不应远超配置值（实测 ${waited}ms）`)
})

test('A3 timeoutMs<=0 ⇒ 原样返回同一个 promise（等同未装本模块）', async () => {
  const work = never()
  assert.equal(raceWithTimeout(work, 0, () => new Error('x')), work)
  assert.equal(raceWithTimeout(work, -1, () => new Error('x')), work)
})

test('A4 壳层：handler 必调 next() —— 证明不短路 answerer 链', async () => {
  let handler
  const ctx = {
    on: (name, fn) => {
      assert.equal(name, 'user-questions/request')
      handler = fn
    },
    logger: () => ({ warn() {} }),
  }
  apply(ctx, { enabled: true, timeoutMs: 1000 })
  assert.equal(typeof handler, 'function', '应已订阅')

  let nextCalls = 0
  const answer = { answers: [{ id: 'q', selected: ['a'] }] }
  const got = await handler({ questions: [{}] }, () => {
    nextCalls += 1
    return Promise.resolve(answer)
  })
  assert.equal(nextCalls, 1)
  assert.deepEqual(got, answer)
})

test('A6 下游先抛错 ⇒ 原错误上抛，不被改写成超时错', async () => {
  const boom = new Error('下游 answerer 崩了')
  await assert.rejects(
    () => raceWithTimeout(Promise.reject(boom), 1000, () => new AskTimeoutError(1000)),
    (err) => {
      assert.equal(err, boom)
      return true
    },
  )
})

test('A3b 壳层：enabled=false 或 timeoutMs<=0 ⇒ 完全不订阅', () => {
  let subscribed = 0
  const ctx = { on: () => { subscribed += 1 }, logger: () => ({ warn() {} }) }
  apply(ctx, { enabled: false, timeoutMs: 1000 })
  apply(ctx, { enabled: true, timeoutMs: 0 })
  assert.equal(subscribed, 0)
})

test('A2b 壳层：无人回答 ⇒ 超时抛错，且日志留痕', async () => {
  let handler
  const warns = []
  const ctx = {
    on: (_name, fn) => { handler = fn },
    logger: () => ({ warn: (msg) => warns.push(msg) }),
  }
  apply(ctx, { enabled: true, timeoutMs: 50 })
  await assert.rejects(
    () => handler({ questions: [{}] }, never),
    (err) => {
      assert.equal(err.name, 'AskTimeoutError')
      return true
    },
  )
  assert.equal(warns.length, 1, '超时应留一条 warn 供事后取证')
  assert.match(warns[0], /超时未获回答/)
})
