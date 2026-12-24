# Scholar agent database files

These two SQL files are written for Neon Postgres. They have been run only on a throwaway local Postgres 16, never on a real database. No database is connected today.

## What is here
1. `001_scholar_telemetry.sql`: anonymous counts for the chat agent, the posterior table, the knowledge gap table and the proposal table.
2. `002_scholar_threads.sql`: threads that link a web chat to an email reply, and the follow up drafts a person reviews.

## What is stored and what is not
1. Stored: intent, action, rule id, mode, the page if it is a real page of the site, the model id and tier, time to first token, total latency, and counts.
2. Never stored: what a visitor typed, what the agent replied, IP address, browser string, name, phone.
3. An email address is stored only as a SHA256 hash, and only in the threads table.

## What Noel would need to do to connect it later
1. Create a Neon project and copy its connection string.
2. Run the two SQL files in order in the Neon SQL editor, as the project owner. The first file makes two group roles.
3. Make two logins, and give each one its group: `create role scholar_site login password '...'; grant scholar_runtime to scholar_site;` and the same for the approving person with `scholar_approver`. Do not let the site use the owner login. An owner skips every rule in the table below.
4. In Vercel, set `DATABASE_URL` to the connection string of the site login and set `SCHOLAR_TELEMETRY_ENABLED` to `true`.
5. Ask Builder to test one write against the live database first. The write uses the Neon SQL over HTTP address built from `DATABASE_URL`. That call has not been tried against a real database yet.

## Who may do what

| Role | May | May not |
|---|---|---|
| `scholar_runtime` (the site) | Add sessions, turns, outcomes, gap counts, threads and drafts. Add a proposal, which always starts as an ungraded draft | Read or change a proposal. Set a grade, a status or an approver. Approve or mark a follow up as sent |
| `scholar_approver` (a person) | Read everything. Grade, approve and promote a proposal. Change the status of a follow up draft or a thread | Change the text of a proposal or a draft |

The check on `promotion_proposals` holds for every role, the owner included: no approved or promoted row without a DMN grade of GOOD or WATCH, an adversary grade of PASS, a named person and a date. A missing value counts as a failed gate.

## Order of writes
The session row is written first, then the turn, then the outcome, one after the other. If the session row fails, the two rows that point at it are not tried.

## From counts to proposals
`aggregateTelemetryToProposals` in `lib/scholar/promotion.ts` turns exported outcome rows into draft proposals. A person runs it offline. No route calls it.

## How it fails
If `DATABASE_URL` is missing, empty or malformed, or a write fails or takes longer than about 1.5 seconds, the write is skipped. The chat reply is never delayed, changed or failed.

One limit to know: the write is started and not waited on. On a serverless host some writes can be cut off when the reply is sent. Builder should decide at go live whether to hand the write to the host's background task helper.

## Other switches, all off by default
1. `SCHOLAR_EMAIL_CONTINUITY_ENABLED`: turns on the email step in the chat and the inbound reply route.
2. `SCHOLAR_INBOUND_SECRET`: shared secret the email provider must send in the `x-scholar-inbound-secret` header. With no secret set, every inbound call is rejected.
3. `SCHOLAR_GHL_SYNC_ENABLED`: lets the tag sync call GoHighLevel. Off means the plan is returned as a dry run record.
4. `SCHOLAR_VENDOR_CC`: the address copied on a booth or vendor follow up draft. Nothing is copied when it is unset.
5. `SCHOLAR_MODEL_ENABLED`: must be `true` for a model to reword answers. It also needs a key. With either one missing the agent answers from the approved cards.
6. `AGENT_GATEWAY_API_KEY`: key for a gateway that serves several providers. `AGENT_GATEWAY_URL` is its chat completions address. When it is unset the address is OpenRouter's. With only `ANTHROPIC_API_KEY`, the `anthropic/` models are called directly and the fallback from another provider is skipped.
7. `AGENT_SCHOLAR_MODEL` (default `anthropic/claude-sonnet-5.6`), `AGENT_FAST_MODEL` (default `anthropic/claude-haiku-4.5`), `AGENT_STRONG_MODEL` (default `anthropic/claude-sonnet-5.6`), `AGENT_FALLBACK_MODEL` (default `openai/gpt-6-luna`).
8. `SCHOLAR_REPLY_DOMAIN`: the mail domain for the reply address shown to the reviewer, `reply+<thread id>@<domain>`.
9. `SCHOLAR_CONTACT_APPROVAL_SECRET`: at least 16 characters. A person's own tool uses it to issue an approval for one thread and one address. Without an approval, or a provider verified reply on the thread, no GoHighLevel contact is looked up or changed.
10. `SCHOLAR_PRIVATE_HASHES`: optional comma separated SHA256 values of extra private names to block. An item may be written as `hash:length:kind`, where a length of six or more also blocks the name inside longer words. The names themselves never go in the repo.

## What the inbound email call must carry
An `eventId`, so a repeated delivery is filed once, and the address the email provider verified, in `verifiedSender` or in the `x-scholar-verified-sender` header. It has to be the same as `from`. The step that calls this route must set it only after a DMARC pass or an aligned DKIM pass.

## Limits
The chat route allows 20 requests a minute for one address, 32 requests at once, and 8 model calls at once. The counts live in the memory of one server instance, so they do not add up across instances. Put a host level limit in front before a model is turned on.

## Governed changes
Visitors can never change what the agent says. Telemetry can only create a proposal in status `draft`. A proposal moves forward only with a DMN grade of GOOD or WATCH, then an adversary grade of PASS, then a named person recorded as approver. The proposal table enforces the same rule with a check constraint.
