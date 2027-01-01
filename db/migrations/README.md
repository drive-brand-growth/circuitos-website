# Scholar agent database files

These two SQL files are written for Neon Postgres. They have been run only on a throwaway local Postgres 16, never on a real database. No database is connected today.

## What is here
1. `001_scholar_telemetry.sql`: anonymous counts for the chat agent, the posterior table, the knowledge gap table and the proposal table.
2. `002_scholar_threads.sql`: email threads, the replies filed on them, and the follow up drafts a person reviews.

## What is stored and what is not
1. Stored: intent, action, rule id, mode, the page if it is a page with the agent, total latency, and counts. The columns for a model call are there and stay empty, because the chat makes none.
2. Never stored: what a visitor typed, what the agent replied, IP address, browser string, name, phone.
3. An email address is stored only as a SHA256 hash, and only in the threads table.

## What Noel would need to do to connect it later
1. Create a Neon project and copy its connection string.
2. Run the two SQL files in order in the Neon SQL editor, as the project owner. The first file makes three group roles.
3. Make three logins, and give each one its group: `create role scholar_site login password '...'; grant scholar_runtime to scholar_site;`, the same for whoever runs the two grades with `scholar_grader`, and the same for the approving person with `scholar_approver`. Never put one login in two groups. Do not let the site use the owner login. An owner skips every rule in the table below.
4. In Vercel, set `DATABASE_URL` to the connection string of the site login and set `SCHOLAR_TELEMETRY_ENABLED` to `true`.
5. Ask Builder to test one write against the live database first. The write uses the Neon SQL over HTTP address built from `DATABASE_URL`. That call has not been tried against a real database yet.

## Who may do what

| Role | May | May not |
|---|---|---|
| `scholar_runtime` (the site) | Add sessions, turns, outcomes and gap counts. File a reply and a draft on a thread that is there. Add a proposal, which always starts as an ungraded draft | Read or change a proposal. Set a grade, a status or an approver. Open a thread, or say who one belongs to. Approve or mark a follow up as sent |
| `scholar_grader` (whoever runs the two gates) | Record the DMN grade, then the adversary grade | Name a person, approve or promote |
| `scholar_approver` (a person) | Read everything. Approve and promote a proposal that passed both gates. Open a thread and tie a contact to it. Change the status of a follow up draft or a thread | Grade a proposal. Change the text of a proposal or a draft |

The rules on `promotion_proposals` hold for every role, the owner included. No approved or promoted row without a DMN grade of GOOD or WATCH, an adversary grade of PASS, a named person and a date. A missing value counts as a failed gate. A trigger lets a proposal take one step per write, in order, and freezes its text. Each step leaves a row in `promotion_steps` with the gate, the result, the database login and the time. No role can write that record by hand.

## Order of writes
The session row is written first, then the turn, then the outcome, one after the other. If the session row fails, the two rows that point at it are not tried.

An inbound reply is one statement: the event, the message, the draft and the change to the thread are stored together or not at all. The same event is filed once. If a person closes or takes over the thread while a reply is being filed, the person wins, and the site reads the thread again.

`python3 -m pytest checks/test_scholar_sql.py` runs both files and that statement on a throwaway local Postgres 16.

## From counts to proposals
`aggregateTelemetryToProposals` in `lib/scholar/promotion.ts` turns exported outcome rows into draft proposals. A person runs it offline. No route calls it.

## How it fails
If `DATABASE_URL` is missing, empty or malformed, or a write fails, the write is skipped. All writes of one chat turn share a budget of 1.5 seconds. When it is spent, the open write is cut off and no further one starts. At most 16 turns write at once on one server, and a turn past that goes uncounted. The chat reply is never delayed, changed or failed.

One limit to know: the write is started and not waited on. On a serverless host some writes can be cut off when the reply is sent. Builder should decide at go live whether to hand the write to the host's background task helper.

## Other switches, all off by default
1. `SCHOLAR_EMAIL_CONTINUITY_ENABLED`: turns on the inbound reply route. It offers nothing to a visitor: the chat has no email step.
2. `SCHOLAR_INBOUND_SECRET`: shared secret the email provider must send in the `x-scholar-inbound-secret` header. With no secret set, every inbound call is rejected.
3. `SCHOLAR_GHL_SYNC_ENABLED`: lets the tag sync call GoHighLevel from a tool a person runs. No route uses it. Off means the plan is returned as a dry run record.
4. `SCHOLAR_VENDOR_CC`: the address copied on a follow up draft when the latest message asks for a booth or vendor spot and for nothing else. Nothing is copied when it is unset.
5. `SCHOLAR_MODEL_ENABLED`: has no effect on the chat. Every public answer comes from an approved card or a fixed reply, and no route can load the model code. It only lets the offline trial in `lib/scholar/model-trial.ts` make a call, and that also needs a key.
6. `AGENT_GATEWAY_API_KEY`: key for a gateway that serves several providers. `AGENT_GATEWAY_URL` is its chat completions address, and it has no default: without it nothing is called. Both are for the offline trial only. With only `ANTHROPIC_API_KEY`, the `anthropic/` models are called directly and the fallback from another provider is skipped.
7. `AGENT_SCHOLAR_MODEL` (default `anthropic/claude-sonnet-5.6`), `AGENT_FAST_MODEL` (default `anthropic/claude-haiku-4.5`), `AGENT_STRONG_MODEL` (default `anthropic/claude-sonnet-5.6`), `AGENT_FALLBACK_MODEL` (default `openai/gpt-6-luna`).
8. `SCHOLAR_REPLY_DOMAIN`: the mail domain for the reply address shown to the reviewer, `reply+<thread id>@<domain>`.
9. `SCHOLAR_CONTACT_APPROVAL_SECRET`: at least 16 characters. A person's own tool uses it to issue an approval for one thread and one address. Without an approval no GoHighLevel contact is looked up or changed. A mail that says who sent it is not an approval.
10. `SCHOLAR_PRIVATE_HASHES`: optional comma separated SHA256 values of extra private names to block. An item may be written as `hash:length:kind`, where a length of six or more also blocks the name inside longer words. The names themselves never go in the repo.

## What the inbound email call must carry
An `eventId`, so a repeated delivery is filed once, and the address the email provider verified, in `verifiedSender` or in the `x-scholar-verified-sender` header. It has to be the same as `from`. The step that calls this route must set it only after a DMARC pass or an aligned DKIM pass. Those vouch for the domain and not for the person, so the address is used to find the thread and for nothing else. It never ties a contact to a thread and never reaches the CRM. A draft is prepared only when a person has put a contact on the thread.

## Limits
The chat route allows 20 requests a minute for one address, 4 at once for one address and 128 at once in all. A request holds its place from the first byte to the answer, and its body has to arrive within 5 seconds. That clock starts when the route does. Behind a middleware Next.js takes in the whole body first, so the middleware of a site should leave `/api/scholar` out. On drivebrandgrowth.com it cannot, because it tells the two hosts apart, and there the limits of the host come first. The counts live in the memory of one server instance, so they do not add up across instances. Put a host level limit in front of it.

## Governed changes
Visitors can never change what the agent says. Telemetry can only create a proposal in status `draft`. A proposal moves forward only with a DMN grade of GOOD or WATCH, then an adversary grade of PASS, then a named person recorded as approver. The proposal table enforces the same order with a trigger, and keeps a record of each step.
