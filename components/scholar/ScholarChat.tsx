'use client'

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import ScholarAvatar from './ScholarAvatar'
import { STARTERS, UI_COPY } from '@/lib/scholar/copy'
import { LIMITS, type ChatTurn, type Citation, type ScholarResponse, type SiteId } from '@/lib/scholar/types'

/*
 * Scholar chat widget. The same component runs on both sites. It uses each
 * site's own color tokens (white page, near black ink) and adds no new chrome.
 * The conversation lives in component state only. Nothing is saved in the browser.
 */

type Bubble = ChatTurn & { citations?: Citation[]; local?: boolean }

function newSessionId(): string | undefined {
  try {
    return globalThis.crypto?.randomUUID?.()
  } catch {
    return undefined
  }
}

export default function ScholarChat({ site, initialOpen = false }: { site: SiteId; initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen)
  const [bubbles, setBubbles] = useState<Bubble[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [offerEmail, setOfferEmail] = useState(false)
  const [email, setEmail] = useState('')
  const [emailState, setEmailState] = useState<'idle' | 'sending' | 'saved' | 'not_saved' | 'error' | 'failed'>('idle')
  const launcherRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const sessionRef = useRef<string | undefined>(undefined)
  const wasOpen = useRef(initialOpen)
  const emailId = useId()

  useEffect(() => {
    if (open) inputRef.current?.focus()
    else if (wasOpen.current) launcherRef.current?.focus()
    wasOpen.current = open
  }, [open])

  // On the document, so Escape closes the panel wherever the focus is, the launcher included.
  useEffect(() => {
    if (!open) return
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) setOpen(false)
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [open])

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [bubbles, busy])

  const history = useCallback((list: Bubble[]): ChatTurn[] => {
    return list
      .filter((b) => !b.local)
      .map((b) => ({ role: b.role, content: b.content }))
      .slice(-LIMITS.maxTurns)
  }, [])

  const send = useCallback(
    async (text: string) => {
      const content = text.trim().slice(0, LIMITS.maxTurnChars)
      if (!content || busy) return
      const next: Bubble[] = [...bubbles.filter((b) => !b.local), { role: 'user', content }]
      setBubbles(next)
      setInput('')
      setBusy(true)
      try {
        if (!sessionRef.current) sessionRef.current = newSessionId()
        const res = await fetch('/api/scholar', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ messages: history(next), site, page: window.location.pathname || '/', sessionId: sessionRef.current }),
        })
        if (!res.ok) throw new Error('bad status')
        const data = (await res.json()) as ScholarResponse
        if (typeof data.reply !== 'string') throw new Error('bad shape')
        setBubbles((prev) => [...prev, { role: 'assistant', content: data.reply, citations: Array.isArray(data.citations) ? data.citations : [] }])
        if (data.offerEmail && emailState === 'idle') setOfferEmail(true)
      } catch {
        setBubbles((prev) => [...prev, { role: 'assistant', content: UI_COPY.error, local: true }])
      } finally {
        setBusy(false)
        inputRef.current?.focus()
      }
    },
    [bubbles, busy, emailState, history, site],
  )

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send(input)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(input)
    }
  }

  const sendEmail = async (e: FormEvent) => {
    e.preventDefault()
    const value = email.trim()
    if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(value) || value.length > 254) {
      setEmailState('error')
      return
    }
    setEmailState('sending')
    try {
      const res = await fetch('/api/scholar/thread', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ site, email: value, messages: history(bubbles) }),
      })
      if (res.status === 400) {
        setEmailState('error')
        return
      }
      if (!res.ok) throw new Error('bad status')
      const data = (await res.json()) as { persisted?: unknown }
      // only the server knows whether the note was stored, so nothing but a plain true counts as saved
      setEmailState(data.persisted === true ? 'saved' : 'not_saved')
      setEmail('')
    } catch {
      setEmailState('failed')
    }
  }

  const showStarters = bubbles.length === 0 && input.length === 0 && !busy

  return (
    <div className="fixed bottom-4 right-4 z-[90] flex flex-col items-end gap-3 print:hidden" data-scholar-chat={site}>
      {open && (
        <div
          role="dialog"
          aria-label={UI_COPY.dialogLabel}
          className="flex h-[min(34rem,calc(100vh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink text-fg shadow-xl"
        >
          <div className="flex items-center gap-3 border-b border-line px-4 py-3">
            <ScholarAvatar site={site} size={32} className="text-fg" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight text-fg">
                {UI_COPY.name}
              </p>
              <p className="font-mono text-xs uppercase tracking-wider text-subtle">{UI_COPY.aiLabel}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={UI_COPY.closeLabel}
              className="flex h-10 w-10 items-center justify-center rounded-full text-fg transition-colors hover:bg-fg/[0.06]"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 3L13 13M13 3L3 13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
            <p className="max-w-[90%] rounded-2xl bg-sunken px-4 py-3 text-sm text-fg">{UI_COPY.greeting}</p>
            {bubbles.map((b, i) =>
              b.role === 'user' ? (
                <p key={i} className="ml-auto max-w-[90%] whitespace-pre-wrap rounded-2xl bg-fg px-4 py-3 text-sm text-ink">
                  {b.content}
                </p>
              ) : (
                <div key={i} className="max-w-[90%] rounded-2xl bg-sunken px-4 py-3 text-sm text-fg">
                  <p className="whitespace-pre-wrap">{b.content}</p>
                  {b.citations && b.citations.length > 0 && (
                    <p className="mt-2 text-xs text-muted">
                      {UI_COPY.sources}:{' '}
                      {b.citations.map((c, j) => (
                        <span key={j}>
                          {j > 0 ? ', ' : ''}
                          {c.href ? (
                            <a href={c.href} className="underline underline-offset-4">
                              {c.title}
                            </a>
                          ) : (
                            c.title
                          )}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              ),
            )}
            {busy && (
              <p className="text-xs text-subtle" role="status">
                {UI_COPY.thinking}
              </p>
            )}
            {showStarters && (
              <div className="flex flex-wrap gap-2 pt-1">
                {STARTERS[site].slice(0, 3).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="rounded-full border border-line-strong px-3 py-2 text-left text-xs text-fg transition-colors hover:bg-fg/[0.05]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {offerEmail && emailState !== 'saved' && emailState !== 'not_saved' && (
              <form onSubmit={sendEmail} className="rounded-2xl border border-line px-4 py-3" noValidate>
                <label htmlFor={emailId} className="block text-xs text-muted">
                  {UI_COPY.emailOffer}
                </label>
                <div className="mt-2 flex gap-2">
                  <input
                    id={emailId}
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (emailState === 'error' || emailState === 'failed') setEmailState('idle')
                    }}
                    placeholder={UI_COPY.emailLabel}
                    className="min-w-0 flex-1 rounded-full border border-line-strong bg-ink px-3 py-2 text-sm text-fg"
                  />
                  <button type="submit" disabled={emailState === 'sending'} className="rounded-full bg-fg px-3 py-2 text-xs font-medium text-ink disabled:opacity-60">
                    {UI_COPY.emailSend}
                  </button>
                </div>
                {(emailState === 'error' || emailState === 'failed') && (
                  <p className="mt-2 text-xs text-fg" role="alert">
                    {emailState === 'failed' ? UI_COPY.emailFailed : UI_COPY.emailError}
                  </p>
                )}
              </form>
            )}
            {(emailState === 'saved' || emailState === 'not_saved') && (
              <p className="text-xs text-muted" role="status">
                {emailState === 'saved' ? UI_COPY.emailThanks : UI_COPY.emailNotSaved}
              </p>
            )}
            <div ref={endRef} />
          </div>

          <form onSubmit={onSubmit} className="border-t border-line px-3 py-3">
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                rows={1}
                maxLength={LIMITS.maxTurnChars}
                aria-label={UI_COPY.placeholder}
                placeholder={UI_COPY.placeholder}
                className="max-h-28 min-h-11 flex-1 resize-none rounded-2xl border border-line-strong bg-ink px-3 py-2.5 text-sm text-fg placeholder:text-subtle"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="h-11 rounded-full bg-fg px-4 text-sm font-medium text-ink transition-opacity disabled:opacity-50"
              >
                {UI_COPY.send}
              </button>
            </div>
            <p className="mt-2 text-xs text-subtle">{UI_COPY.footnote}</p>
          </form>
        </div>
      )}

      <button
        ref={launcherRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={UI_COPY.launcherLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-scholar-launcher=""
        className="flex h-14 items-center gap-2 rounded-full border border-line-strong bg-ink pl-2 pr-4 text-fg shadow-lg transition-transform duration-200 hover:scale-[1.02]"
      >
        <ScholarAvatar site={site} size={40} className="text-fg" />
        <span className="text-sm font-medium">{UI_COPY.name}</span>
        <span className="font-mono text-xs uppercase tracking-wider text-subtle">AI</span>
      </button>
    </div>
  )
}
