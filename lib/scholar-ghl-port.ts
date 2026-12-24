import type { GhlPort } from '@/lib/scholar/ghl-sync'

/*
 * Site specific bridge from the shared Scholar sync plan to GoHighLevel.
 * The existing client in lib/ghl.ts only syncs a scored lead, so this port
 * makes the three small calls the Scholar plan needs, with the same API base
 * and version. It is built only when the sync flag is on and settings exist.
 */
const API_BASE = 'https://services.leadconnectorhq.com'
const API_VERSION = '2021-07-28'

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GHL_API_KEY ?? ''}`,
      'Content-Type': 'application/json',
      Version: API_VERSION,
    },
  })
  if (!res.ok) throw new Error(`GHL call failed with status ${res.status}`)
  return (await res.json()) as T
}

export function ghlPort(): GhlPort {
  const locationId = process.env.GHL_LOCATION_ID ?? ''
  return {
    async findContactByEmail(email) {
      const data = await call<{ contact?: { id?: string } | null; contacts?: Array<{ id?: string }> }>(
        `/contacts/search/duplicate?locationId=${encodeURIComponent(locationId)}&email=${encodeURIComponent(email)}`,
      )
      return data.contact ?? data.contacts?.[0] ?? null
    },
    async addTags(contactId, tags) {
      await call(`/contacts/${encodeURIComponent(contactId)}/tags`, { method: 'POST', body: JSON.stringify({ tags }) })
    },
    async addNote(contactId, body) {
      await call(`/contacts/${encodeURIComponent(contactId)}/notes`, { method: 'POST', body: JSON.stringify({ body }) })
    },
  }
}
