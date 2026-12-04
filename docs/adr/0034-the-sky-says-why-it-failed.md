# 34. The sky says why it failed, in the reader's words

Date: 2026-12-04

## Status

Accepted. The sky's own counterpart of ADR 0030.

## Context

ADR 0030 gave every refusal of the API a stable code, so the interface says it
in the reader's language and keeps the server's English for logs. The sky's
own failures were left out of that: no server answers them. They happen in the
browser -- the renderer cannot start, the tiles' manifest is not there -- and
were shown as their message, which is the developer's English: "WebGL2 is not
available", a shader's compile log, "the sky has not been built yet: run
`lyrid layout --tiles`". On a Russian screen that is a line in the wrong
language; on any screen it tells a listener to run a command on a server they
do not have.

## Decision

**A failure of the sky is a `SkyFailure`: a code for the reader, the detail for
the console** (`web/src/sky/failure.ts`). The codes are a closed list:

| Code | When |
| --- | --- |
| `no-webgl2` | the browser has no WebGL 2, or has it turned off |
| `graphics` | WebGL 2 would not build what the sky is drawn with: a shader that did not compile or link, a buffer it would not give |
| `not-built` | the manifest answers 404: this stand's sky was never cut |
| `unreadable` | the server answered, and not with a sky: a proxy's page, another shape, a 4xx |
| `unreachable` | no answer, or a 5xx: the connection, or a stand restarting |
| `unknown` | anything else, which is a defect here and still gets a sentence |

The renderer throws them, `fetchSky` maps every way the manifest can fail to
one, and the sky component turns whatever else it catches into `unknown`. The
interface says `sky.failure.<code>` from the catalogue and logs
`lyrid: the sky could not be shown (<code>): <detail>` to the console, where
the shader's log and the `lyrid layout --tiles` hint now live.

The code, not the sentence, is the component's state: the words are looked up
while rendering, so the effect that builds the WebGL context no longer needs
the translator at all.

A test holds every code to a message in every catalogue. The locale check reads
literal keys only, and `sky.failure.${code}` is built at runtime; without the
test a new code would reach the reader as its key.

## Consequences

- A stand without its sky tells a visitor so in their language; the operator
  reads the command in the console, which is where an operator looks.
- A new way for the sky to fail is a new code: the type makes it a choice
  rather than a string, and the test asks for its words.
