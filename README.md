# @ropia/browser

Ropia for apps that run on a user's device: a website, a single-page app, a
phone app.

Everything is decided on Ropia's side. This SDK is given the answers and
reads them. It never holds your rules, never sees a segment or a rollout
percentage, and never sends anything back.

```ts
import { Ropia } from '@ropia/browser';

const ropia = new Ropia({ answers: window.__ropia });

if (ropia.isOn('new-checkout')) showNewCheckout();
```

## Two ways to start it

**Your server put the answers in the page.** Your backend already uses a
Ropia SDK, so it can build the answers for this user and render them into the
HTML. The SDK is ready the moment it is made, with no request and nothing to
wait for. This is the right way for a page that is rendered for each visit.

`answersForDevice` gives you an object. Write it into the page as JSON, with
`<` escaped, so that a config value containing `</script>` cannot end the
element early and become markup:

```js
// On your server, with any template engine.
const ropiaAnswers = JSON.stringify(ropia.answersForDevice({ userId: user.id, plan: user.plan }))
  .replace(/</g, '\\u003c');
```

```html
<!-- EJS. Use the tag that does NOT escape: this is already JSON. -->
<script>window.__ropia = <%- ropiaAnswers %>;</script>
```

Then `new Ropia({ answers: window.__ropia })`. Any engine will do; what
matters is that the value reaches the page as JSON and that `<` is escaped.

**The app asks Ropia itself.** Give it a device key from the console. A
device key is public: it is read out of your page by anyone who looks, so it
can do one thing only, which is ask for these answers in one environment.

```ts
const ropia = new Ropia({ deviceKey: 'rp_device_…', context: { userId: user.id, plan: user.plan } });
await ropia.refresh();
```

**Both together** is the ordinary case for a single-page app: ready on the
first paint, and current for as long as the tab is open.

## Reading an answer

| Call | Returns | While unknown |
| --- | --- | --- |
| `isOn(key, whenUnknown = false)` | whether this flag is on | `whenUnknown` |
| `config(key, whenUnknown)` | the config's value | `whenUnknown` |
| `isAllowed(key)` | whether this user may use the entitlement | `false` |
| `isKilled(key)` | whether the guarded path is blocked | `false` |
| `maintenance()` | `{ refuseRequests, message, httpResponse, retryAfterSeconds }` | does not refuse |

`isOnDetail`, `configDetail` and `isAllowedDetail` take the same arguments and
also tell you why. Use `isOnDetail` for a flag behind an experiment: the
`variantId` is the one thing the experiment exists to produce.

Every read is synchronous and none of them throws. "Unknown" means no answers
have arrived yet, or the key is not among them, and the reason is `NOT_FOUND`.

**The context is given once**, when you make the SDK or to `setContext()`, so
a read takes a key and nothing else. Other Ropia SDKs take the context on
every call; here the answers are already decided, so there is nothing to
decide them against.

## Only what you switched on

A flag, config, entitlement or kill switch reaches a device only when its
"Check on users' devices" switch is on in the console. Everything else is
never sent, not even its name. That is the same on both ways in.

## Entitlements need a signed context

Anyone can open your page, read the device key out of it and ask Ropia for
answers about a user they made up. For a flag that gets them a button that
does nothing. For an entitlement it would get them your paid features.

So a device key is in one of two states, and the console says which:

- **Signed contexts off.** Flags, configs, kill switches and maintenance
  mode. `isAllowed` is always false, with the reason `CONTEXT_NOT_SIGNED`.
- **Signed contexts on.** Your own server signs the facts about the user with
  the key's signing secret, using `signedContextForDevice` in your server
  SDK, and puts that one string in the page. Ropia checks it on every
  request, and answers entitlements.

```ts
const ropia = new Ropia({
  deviceKey: 'rp_device_…',
  signedContext: window.__ropiaContext,
  renewContext: () => fetch('/ropia-context').then(r => r.text()),
});
```

A signature lasts an hour by default and a day at most. When Ropia refuses
one — including when it has run out — the SDK calls `renewContext` once and
tries again. It does not watch the clock: the signature is one opaque string
and this SDK never takes it apart, so a refusal is what tells it. Signing in
or out changes who the user is, so call `setSignedContext()` with a fresh one.

**This is not your access control.** A signed context proves the facts came
from your server. It does not stop someone ignoring a `false` and calling
your API anyway. Check the entitlement again where the work happens.

## Staying current

With a device key, the SDK asks again **every 30 seconds**, and again
whenever the tab is looked at again. Ropia names that number in each answer,
so it can change without a new version of this SDK.

A change you make in the console is seen on one of those asks. It is **not**
seen within 30 seconds, and nothing here will tell you otherwise: the ask
itself takes time, a refused ask waits before trying again, a browser slows
or suspends the timers of a tab nobody is looking at, and a page given only
rendered answers never asks at all. Where something must stop at once, stop it on the server that serves
the request, where your server SDK has it within a second.

Without a device key the SDK holds what the page gave it for as long as the
page is open. A page that is rendered again on every visit is current enough
by being rendered again.

## What Ropia is told

Nothing about your users. The facts you pass are read to answer the request
and are not written down: no names, no values, no identifiers, signed or not.
Answers rendered into your page never reach Ropia at all. This SDK sends no
counts and no experiment assignments; the counting happens where the
answering does.

## Options

| Option | Meaning |
| --- | --- |
| `answers` | answers your server rendered into the page |
| `deviceKey` | a device key from the console. Public by design |
| `context` | the facts about this user, where the key does not use signed contexts |
| `signedContext` | the one string your server signed, where it does |
| `renewContext` | asks your server for a fresh signed context |
| `refreshOnFocus` | ask again when the tab is looked at again. On by default |
| `baseUrl` | where Ropia is. Defaults to `https://api.ropia.co` |

## Status

`ropia.status` reports `ready`, `version`, `generatedAt`, `environment`,
`gaveUp`, `closed` and `lastError`. Reading a flag depends on none of it.

`ropia.on('update', …)` fires when new answers arrive. `ropia.on('error', …)`
fires when something failed; the SDK is already handling it. `ropia.close()`
stops it asking, and the answers it holds stay readable.

A page given answers for one environment and a device key for another is the
mistake that actually happens, so the SDK refuses the second set of answers,
keeps the first, and reports `ENVIRONMENT_MISMATCH`.

When Ropia cannot answer, the page keeps what it already holds and waits
longer before each try, doubling up to five minutes, so a bad hour does not
turn every open page into load. A `Retry-After` from Ropia is waited out as
sent. A key that was revoked, an address the key does not list, or a request
Ropia could not read stop it asking altogether: nothing changes until the key
or the page does.

## Working on this SDK

```sh
npm test
npm run typecheck
npm run build
```

`conformance/v1/device` is a copy of the suite in `ropia-be`. It pins what a
device is given, so this SDK and every other one agree. Refresh it with
`npm run conformance:sync` and run the tests.
