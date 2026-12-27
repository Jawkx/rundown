# Refused shares now say how to get access

Sharing a document is in beta, so most accounts are turned away. Until now they saw "isn't open to this account" and nothing else, and the maintainers couldn't see that it had happened. This PR changes the message and records how each share ended.

```mermaid diff
 flowchart TD
   CLI[product-doc share] -->|create document| API[Share API]
   API --> Allowed{Account allowed?}
-  Allowed -->|no| Old[Says no, and stops there]
+  Allowed -->|no| New[Says how to ask for access]
+  CLI -->|share_result| PostHog[PostHog]
   click API [[src/cloud/documents.ts#createDocument]]
   click New [[src/cloud/documents.ts#requireUser]]
   click Old [[before:src/cloud/documents.ts#requireUser]]
   click PostHog [[src/cli.ts#L261-L268]]
   click CLI --> PostHog [[src/cli.ts#L261-L268]]
```

## What happens to a refused account

```services
start "Someone without access runs product-doc share"
service CLI "product-doc share" [[src/publish/share.ts#shareDocument]]
  state outcome = running
service API "share.productdoc.dev" [[src/cloud/documents.ts#handleDocuments]]
  state documents = none
service PostHog "anonymous usage events"
  state share_result = no event

step "The CLI asks for a new document"
  > The document is already bundled and checked by now, but none of it has been uploaded.
  CLI -> API: POST /api/documents [[src/publish/share.ts#shareDocument]]
step "The API refuses the account"
  > The status was already 403. The text that comes with it is new.
  API -> CLI: 403 in beta, ask for access [[src/cloud/documents.ts#requireUser]]
  CLI.outcome = failed, 403
step "The CLI turns the error into a fixed code"
  > PostHog gets this code. The message stays on the machine, because it can hold a file path.
  CLI.outcome = not_allowed [[src/errors.ts#failureReason]]
step "The CLI records it, then prints the message"
  CLI -> PostHog: ok: false, reason: not_allowed [[src/cli.ts#L261-L268]]
  PostHog.share_result = not_allowed
```

## Check these first

1. [[src/errors.ts#failureReason]] trusts any `failureReason` that is a string. Before, it trusted any value at all.
2. [[src/errors.ts#DiffmapShareError]] falls back to `other` when a caller forgets to pass a reason, so a gap shows up in the data and not as a type error.
3. [[src/publish/auth.ts#login]] now tells apart a cancelled sign-in, an expired one and a failed one.

## Tests and docs

[[src/publish/share.test.ts]] signs in as an account that isn't allowed and checks the new message.

[[src/cli.test.ts]] runs the real command against a fake server. It covers a refused share, a finished one, and stopping a link, and checks that no file path or token ends up in the events.

[[TELEMETRY.md]] promises to list everything the CLI sends, so it gets the new event and a meaning for each new reason.
