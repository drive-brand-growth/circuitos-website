# Scholar agent database files

These two SQL files are written for Neon Postgres. No job has run them. No database is connected today.

## What is here
1. `001_scholar_telemetry.sql`: anonymous counts for the chat agent, the posterior table, the knowledge gap table and the proposal table.
2. `002_scholar_threads.sql`: threads that link a web chat to an email reply, and the follow up drafts a person reviews.

## What is stored and what is not
1. Stored: intent, action, rule id, mode, timing, and counts.
2. Never stored: what a visitor typed, what the agent replied, IP address, browser string, name, phone.
3. An email address is stored only as a SHA256 hash, and only in the threads table.

## What Noel would need to do to connect it later
1. Create a Neon project and copy its connection string.
2. Run the two SQL files in order in the Neon SQL editor.
3. In Vercel, set `DATABASE_URL` to the connection string and set `SCHOLAR_TELEMETRY_ENABLED` to `true`.
4. Ask Builder to test one write against the live database first. The write uses the Neon SQL over HTTP address built from `DATABASE_URL`. That call has not been tried against a real database yet.

## How it fails
If `DATABASE_URL` is missing, empty or malformed, or a write fails or takes longer than about 1.5 seconds, the write is skipped. The chat reply is never delayed, changed or failed.

One limit to know: the write is started and not waited on. On a serverless host some writes can be cut off when the reply is sent. Builder should decide at go live whether to hand the write to the host's background task helper.

## Other switches, all off by default
1. `SCHOLAR_EMAIL_CONTINUITY_ENABLED`: turns on the email step in the chat and the inbound reply route.
2. `SCHOLAR_INBOUND_SECRET`: shared secret the email provider must send in the `x-scholar-inbound-secret` header. With no secret set, every inbound call is rejected.
3. `SCHOLAR_GHL_SYNC_ENABLED`: lets the tag sync call GoHighLevel. Off means the plan is returned as a dry run record.
4. `SCHOLAR_VENDOR_CC`: the address copied on a booth or vendor follow up draft. Nothing is copied when it is unset.
5. `SCHOLAR_MODEL` and `ANTHROPIC_API_KEY`: both must be set for a model to reword answers. With either one missing the agent answers from the approved cards.
6. `SCHOLAR_PRIVATE_HASHES`: optional comma separated SHA256 values of extra private names to block. The names themselves never go in the repo.

## Governed changes
Visitors can never change what the agent says. Telemetry can only create a proposal in status `draft`. A proposal moves forward only with a DMN grade of GOOD or WATCH, then an adversary grade of PASS, then a named person recorded as approver. The proposal table enforces the same rule with a check constraint.
