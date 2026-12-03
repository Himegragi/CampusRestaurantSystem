import assert from 'node:assert/strict'
import test from 'node:test'
import { next } from './order-state-machine.ts'

test('備妥先成功，拒絕舊畫面的取消，但允許從新畫面取消', () => {
  const status = next('PREPARING', 'PREPARING', 'ready', 'MERCHANT')
  assert.equal(status, 'READY_FOR_PICKUP')
  assert.equal(next(status, 'PREPARING', 'cancel', 'MERCHANT'), null)
  assert.equal(next(status, status, 'cancel', 'MERCHANT'), 'CANCELLED')
})

test('取消先成功，拒絕舊畫面的備妥', () => {
  const status = next('PREPARING', 'PREPARING', 'cancel', 'MERCHANT')
  assert.equal(status, 'CANCELLED')
  assert.equal(next(status, 'PREPARING', 'ready', 'MERCHANT'), null)
})

test('接單成功後拒絕學生取消，即使學生已讀到最新狀態', () => {
  const status = next('PENDING_ACCEPTANCE', 'PENDING_ACCEPTANCE', 'accept', 'MERCHANT')
  assert.equal(status, 'PREPARING')
  assert.equal(next(status, 'PENDING_ACCEPTANCE', 'cancel', 'STUDENT'), null)
  assert.equal(next(status, status, 'cancel', 'STUDENT'), null)
  assert.equal(next('PENDING_ACCEPTANCE', 'PENDING_ACCEPTANCE', 'cancel', 'STUDENT'), 'CANCELLED')
})
