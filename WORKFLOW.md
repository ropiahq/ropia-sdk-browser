# Ropia Browser SDK Workflow

The build standard for `@ropia/browser`, and the gate every file passes before
it is committed.

`~/ropia-be/docs/SDK_API.md` is the contract every Ropia SDK follows, whatever
the language, and says what the public API is called. This document says what
a file must be true of to earn its commit.

This SDK runs on somebody else's device, inside a page whose owner did not
write it. That is the one difference from its siblings, and most of what
follows below section 3 comes from it.

## How this is used

Before a file is committed, read it against this document. Every rule, not the
ones that come to mind. A file that fails a rule is not committed until it
passes, or until the exception is written in the file and says why.

The gate is per file, not per change. A file you touched for one line is read
whole, because that is the moment its problems are cheapest to fix.

## 1. Structure

**One job per file.** A file does one thing and its name says which. If you
cannot name it without "and", "utils", "helpers" or "common", it is doing more
than one job.

**Split by concern, not by size.** Two files that must change together are one
concern and belong together. Cutting a file in half at line 200 to meet a
number makes the code worse, not better.

**No file over 200 lines.** Past that, a file is almost always holding more
than one job. Treat it as a defect to be fixed, not a limit to squeeze under.
It is not a licence to break the first rule either: a file that genuinely
needs more goes on the list below, and that is rarer than it feels.

**Names say exactly what is inside.** A reader should know what a file, type
or function contains before opening it. Precision beats brevity.

Test data, fixtures and generated files are exempt. They are data, not jobs.

A file that genuinely needs more is listed below rather than carrying a note
about it. This repository is public, and a reader opening a file should meet
the code, not our housekeeping. Nothing goes on this list without a reason
someone else would accept.

- None. Every file is inside the limit.

## 2. Documentation

Every exported function, class and method has a TSDoc block. So does every
internal one that has a side effect, a non-obvious constraint, or a return
value whose meaning is not already in its type.

A constructor is the exception. It earns a block only when it does more than
take the parameters its class already documents: starting work, rejecting an
argument, or applying a default worth knowing. Assigning fields does not.

A TSDoc block says what the signature cannot:

- what the function throws, and when;
- what it mutates or keeps between calls;
- what the return value means, when the type does not say;
- the unit, the bound, or the condition a number carries.

Do not repeat types in `@param`. TypeScript owns the types; a second copy goes
stale. Write `@param key - Which flag to read.`, never `@param {string} key`.

A TSDoc block on anything `index.ts` exports is customer-facing writing. It is
what someone sees in an editor tooltip while deciding whether to use Ropia, and
it ships with the package. Notes to ourselves stay out of it: how a file is
organised, an exception to a rule here, or anything left to do belongs in a
`//` comment, which no tooltip shows.

Every word a person reads follows `~/ropia-fe/docs/WORDING.md`, including the
README, every TSDoc block and every error message. Route paths and
machine-readable codes are exempt; prose is not.

Nothing at the top of a file talks about the file: its length, how it is
organised, or why it is an exception. A doc comment attached to a declaration
is documentation, not that.

No file header that repeats documentation living elsewhere. If the README
already says what a file needs or how to run it, the header is a second copy
to keep in step.

## 3. Comments

Delete the comment, then ask whether the code still defends itself. If a
competent reader could now remove or simplify that line without knowing they
had broken something, the comment is load-bearing. If the code already says it,
the comment is a second copy that will rot.

Keep a comment for what is invisible at the line it sits above:

- a browser behaviour you cannot see in a unit test;
- a way the code shows one user another user's answers;
- a timing or ordering constraint imposed from outside;
- a deliberate tradeoff, with the condition that would reverse it.

Cut a comment that restates the code, repeats a TSDoc block a few lines up,
explains an ordering the code already makes plain, or copies a rule out of a
standard this repository already follows. The standard is the one copy.

Remove a comment the moment the behaviour it describes changes.
**No comment over two lines.** Not a style preference: a fact that needs more
than two is either several facts, where one of them is the one that matters,
or it belongs in the doc block of the thing it describes, where a tooltip
shows it. A comment sitting on a single property or argument is one line or
none. This is checkable without taste:

```
awk '/^[[:space:]]*\/\//{if(!n)s=FNR;n++;next}{if(n){if(n>2)print FILENAME":"s" ("n" lines)";n=0}}' src/*.ts
```


## 4. Nothing a page does may be made worse by this SDK

A page was working before Ropia was added to it. Every rule here is a way of
not taking that away.

**Reading never fails.** `isOn`, `config`, `isAllowed`, `isKilled` and
`maintenance` are synchronous, answer under every condition — before the first
answers arrive, after a failure, after `close()`, for keys that do not exist —
and never throw or return `undefined`. A failure reaches the application
through the `error` event and `status.lastError`, where it cannot break a
render.

**Answers are taken whole or not at all.** There is no moment at which a
caller reads a flag from one version and a config from another, and a set that
cannot be read does not replace one that could.

**A decision that would fail open is refused, not guessed at.** A kill switch
or a maintenance flag that is present and not a boolean is a `PROTOCOL` error.
Coerced, it would read as "carry on serving", which is the opposite of what it
was sent to say.

**What is handed out cannot be changed under the next caller.** Config values
are frozen all the way down and typed `Frozen<T>`, so one caller cannot alter
what a later one reads.

**A grant belongs to the user it was given to.** The moment the context
changes, entitlements read false. Flags and configs keep reading, so the page
does not go blank, but nothing a page shows about what somebody may use
survives the person it was about.

**Nothing about the user leaves the page except to Ropia.** No context value,
no key and no identifier reaches a log, a URL, a redirect or an error message
an application might surface. Requests carry `redirect: 'error'` and
`credentials: 'omit'`, because the defaults do the opposite.

**`close()` means closed.** After it the SDK asks for nothing, schedules
nothing, holds no listener that keeps the page alive, and does not apply
answers that were already on their way.

**Every wait has a stated end, and an end a timer can hold.** A request, a
body and a call to `renewContext` each carry a deadline. `setTimeout` counts
in a signed 32-bit number of milliseconds, so any wait that could exceed it is
served in lengths the timer can hold: handed one directly, it fires at once
and turns an instruction to wait into a page asking over and over.

**One answer to "may we ask yet".** The timer, the tab being looked at again,
an explicit `refresh()` and a change of user all go through the same gate. A
`Retry-After` that one way in respects and another bypasses is not a limit.

## 5. Use the platform

The browser, and nothing else. This package has no dependencies and should not
gain one: an SDK that drags in a HTTP client is an SDK that argues with the
page's own, and every kilobyte here is on somebody's first paint.

- No `node:` imports in `src/`, and no Node-only globals. This runs in a
  browser, a worker and a phone app's web view. `test/` runs under Node and
  uses `node:test` and `node:assert/strict`.
- `AbortController` for cancellation. Where a deadline must be drivable by a
  test's clock, a `setTimeout` on a controller is preferred to
  `AbortSignal.timeout`, whose timer no test can advance; the file says so
  where it does this.
- `Object.create(null)` for anything keyed by a name Ropia chose, so
  `__proto__` and `constructor` are ordinary keys.
- `Object.freeze` for anything handed to a caller, applied to every object
  underneath and not just the outer one.

Private members use `#`, never TypeScript's `private`. `private` is erased at
compile time, so at runtime the member is an ordinary public property: a
consumer can read it, `Object.keys` lists it and `JSON.stringify` writes it
out. A device key is public by design, but a signed context is not something
to leave lying on an object an application might log.

No non-null assertion. `value!` says a reader is wrong without saying why.
Narrow the type, pass the value as an argument, or throw an error that names
what was missing.

In a test, assert the precondition instead. `assert.ok(asked, 'the SDK should
have asked once')` both checks it and narrows the type, and it turns
`Cannot read properties of undefined` into a sentence naming what did not
happen.

No `any` on anything exported. Where an answer is genuinely untyped, because a
page hands over whatever its server wrote, it is `unknown` and read before it
is used.

This repository is hand-formatted, and no formatter runs over it. Prettier
cannot keep a one-line method body, so it expands the simple getters and the
wrapped argument lists this file's own line limit depends on: run it and
`asking.ts` goes straight past 200. `.prettierignore` holds the whole
repository for that reason, and `.editorconfig` records the settings the
source already follows — two spaces, LF, a final newline. Reformatting is a
change to be decided, not something a stray command does on the way past.

## 6. Verification

Run it. Reading the code is not evidence, and neither is a type that compiles.

Match the check to what could actually break:

- any source change: `npm run typecheck` and `npm test`;
- anything a caller sees: `npm run build` and `npm pack`, then compile a
  consumer against the packed declarations under both `nodenext` and
  `bundler` resolution;
- a change to what a set of answers means: the conformance suite, which
  `npm test` runs, against fixtures that must stay byte-identical to the
  backend's and the server SDKs';
- comments or prose only: typecheck is enough, and say so.

When a defect is fixed, run the failure it used to cause and show that it is
gone. Put the old behaviour back, watch the new test go red, then restore it.
A fix with no demonstration is a claim.

State what was run and what was not. An unrun gate named plainly is fine; an
unrun gate left unmentioned is not.

## Definition of done

A file earns its commit when:

- it does one job, named accurately, within the line limit or with a stated
  reason;
- every function that needs a TSDoc block has one, and each block says
  something the signature cannot, in the words `WORDING.md` allows;
- every comment left in it would be missed if deleted;
- nothing it does can make a page worse: no read that throws, no half-applied
  answers, no grant outliving its user, no wait without an end;
- it carries no non-null assertion, no exported `any`, no new dependency, and
  no `node:` import where it ships;
- the checks that could fail for it have been run, and the ones that were not
  run are named.

Compiling is necessary, not sufficient.

## Enforcement bias

When in doubt:

- choose a read that answers over a read that throws;
- choose refusing an answer over guessing at a decision;
- choose a bound over an open wait;
- choose deleting a comment over keeping one that might matter;
- choose the platform's primitive over your own;
- choose running the check over reasoning about it;
- choose fixing the file you touched over leaving it as you found it.
