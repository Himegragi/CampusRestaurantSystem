import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, api } from '../api/client'
import type { LoginResult } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { useAction } from '../ui/useAction'
import { useAuth } from './AuthProvider'

/** 沒有 Retry-After 時的重寄等待秒數（SDS：同一信箱 60 秒內不能重寄） */
const DEFAULT_COOLDOWN = 60

export function LoginPage() {
  const auth = useAuth()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [countdown, setCountdown] = useState(0)
  const [codeSent, setCodeSent] = useState(false)

  const counting = countdown > 0
  useEffect(() => {
    if (!counting) return
    const t = setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000)
    return () => clearInterval(t)
  }, [counting])

  const requestCode = useAction(async () => {
    setCodeSent(false)
    try {
      await api.post('/auth/code', { email: email.trim() })
    } catch (e) {
      if (e instanceof ApiError && (e.status === 429 || e.status === 503)) {
        // 寄信失敗也會進入冷卻。429 與 503 都依 Retry-After 倒數。
        setCountdown(e.retryAfterSeconds ?? DEFAULT_COOLDOWN)
        if (e.status === 429) setStep('code')
      }
      throw e
    }
    setStep('code')
    setCountdown(DEFAULT_COOLDOWN)
    setCodeSent(true)
  })

  const login = useAction(async () => {
    await api.post<LoginResult>('/auth/login', { email: email.trim(), code: code.trim() })
    await auth.refresh()
  })

  const onEmailSubmit = (e: FormEvent) => {
    e.preventDefault()
    void requestCode.run()
  }
  const onCodeSubmit = (e: FormEvent) => {
    e.preventDefault()
    // 登入成功後 refresh() 讓 auth 變成 authenticated，由 App 依角色導向
    void login.run()
  }

  const busy = requestCode.pending || login.pending
  const resendDisabled = busy || countdown > 0

  return (
    <section className="card login">
      <h1>登入</h1>
      {step === 'email' ? (
        <form onSubmit={onEmailSubmit}>
          <label className="field">
            <span>電子郵件</span>
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </label>
          <button className="btn btn--primary" type="submit" disabled={busy || countdown > 0}>
            寄送驗證碼
          </button>
          {countdown > 0 && <p className="hint">請於 {countdown} 秒後再試</p>}
          <ActionStatus state={requestCode.state} />
        </form>
      ) : (
        <>
          <form onSubmit={onCodeSubmit}>
            {codeSent ? (
              <>
                <p className="hint">驗證碼已寄到 {email.trim()}</p>
                <p className="status status--success">驗證碼已寄出，請到信箱查看</p>
              </>
            ) : (
              <p className="hint">若已收到驗證碼，可在下方輸入。</p>
            )}
            <label className="field">
              <span>驗證碼</span>
              <input
                type="text"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={busy}
              />
            </label>
            <button className="btn btn--primary" type="submit" disabled={busy || code.trim() === ''}>
              登入
            </button>
            <ActionStatus state={login.state} />
          </form>
          <div className="login__resend">
            <button
              className="btn"
              type="button"
              onClick={() => void requestCode.run()}
              disabled={resendDisabled}
            >
              重新寄送驗證碼
            </button>
            {countdown > 0 && <span className="hint">{countdown} 秒後可重寄</span>}
            <ActionStatus state={requestCode.state} />
            <button
              className="btn btn--link"
              type="button"
              onClick={() => {
                setStep('email')
                setCode('')
                login.reset()
                requestCode.reset()
              }}
              disabled={busy}
            >
              改用其他信箱
            </button>
          </div>
        </>
      )}
      {auth.error && <p className="status status--error" role="alert">{auth.error}</p>}
    </section>
  )
}
