# Reviewed action handoff

**Adjust before adoption.** Keep confirmation in Brigade. Store a permanent action ID and the exact approved
revision, destination and reminder preference before dispatch. A durable outbox consumer needs a single writer
per action and a provider key it can look up after losing a response. A line number alone changes under edits.

## Experiment

Run the follow-up tests in `packages/schema` with `vp test tests/followups.test.ts`. Set
`BRIGADE_TEST_FOSSIL` to the path of a Fossil executable to use a fresh local ticket repository.
The default test uses an in-memory tracker. Both run the named schema mutations with synthetic data.

1. Disable AI drafts, write a postmortem manually and select the second recommendation of revision 1.
   Assign it to a responder, due 2 November 2026 with a 09:00 UTC reminder. Check the scheduled instant.
2. Declining, choosing an old revision or acting as a viewer produced zero follow-ups.
3. Confirm once. Drop the response after the tracker creates the issue. The follow-up survived without a link.
   Retry using the incident, revision, line and stable follow-up ID. The lookup found one ticket and Brigade
   saved its UUID in the issue link. The host is a placeholder for the local repository.
4. Change the title and mark the task done. The same ticket changed title and closed. The incident timeline
   showed the addition, link, edit and completion. The owner had no further reminder scheduled.

## Limits

The Fossil 2.18 experiment uses its subsystem field for correlation and comment for the selected reminder.
Brigade owns the assignee and deadline. RFC 0013 still schedules email at 09:00 local time. Supporting a
different hour needs a scheduling decision under Q24. The experiment checks scheduling without sending email.

The adapter processes one action sequentially. Concurrent lookups can race, and an in-memory confirmation
cannot recover from a process restart. Test a durable claim and a provider with atomic idempotency before
enabling exports. Only the reviewed title and tracking metadata should leave the workspace. Changes flow from
Brigade to the tracker. Reverse edits need an authorization and conflict policy.
