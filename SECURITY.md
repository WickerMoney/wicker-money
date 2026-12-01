# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability.

The preferred channel is GitHub private vulnerability reporting: open this
repository's **Security** tab and choose **Report a vulnerability**.

If that is not available, email
[support@wicker.money](mailto:support@wicker.money). This mailbox forwards to the
maintainer.

Include what you found, the version or image tag you tested, and steps to
reproduce. Please leave real financial data, tokens and secrets out of your
report.

## Supported versions

Wicker Money is pre-1.0. Only the latest release is supported. Fixes are not
backported to older versions.

## What to expect

This project has a single maintainer. Reports are handled on a best-effort
basis, and I aim to acknowledge a report within 7 days. That is a target, not a
commitment.

## Scope

In scope:

- The self-hosted app (`apps/api`, `apps/web`)
- The bundled plugins (`plugins/*`)
- The plugin SDK (`@wickermoney/plugin-sdk`) and UI kit (`@wickermoney/ui-kit`)
- The container image (`ghcr.io/wickermoney/wicker-money`)

Particularly interesting, because the design leans on them:

- Anything that lets one user read or modify another user's rows (tenant
  isolation is enforced with PostgreSQL row-level security).
- A way out of the plugin boundary. A UI plugin that runs in the isolated
  runtime is confined to a sandboxed frame and reaches data only through the
  host, with a short-lived token that carries just its manifest's grants. These
  are in scope: reading or changing data outside those grants; getting the host to
  save a file for a plugin that is not bundled, or one its checks refuse; obtaining the
  user's session token or refresh cookie; reaching authentication, the data
  export, the erase actions, plugin management or another plugin's routes; and
  getting the host to run a plugin file that does not match its integrity pin, or
  to run a plugin served from another origin inside the app's own page. Today
  every bundled plugin's UI runs in that frame (see "Who runs where").
- A bundled plugin's server-side code reaching a table its manifest never
  requested through its normal query path (guarded by a per-plugin PostgreSQL
  role; see "Things worth knowing" for what that does not cover).
- Authentication, session and refresh-token handling.

Out of scope:

- Deployments that run in production over plain HTTP with `COOKIE_SECURE=false`.
  The app warns about this at startup; put it behind HTTPS instead.
- Instances left with `REGISTRATION_ENABLED=true` on a network you do not
  control. That setting is deliberate and documented. Unless
  `BOOTSTRAP_OWNER_EMAIL` is set, the first account to register on such an
  instance becomes its owner; the variable does not verify the address, so it
  does not stop someone who knows it from registering it first.
- Vulnerabilities in a third-party plugin's own code. The boundary is meant to
  contain such a plugin, and a bug inside it is that author's to fix.
- What an isolated plugin can already read with its grants, and sending that out
  through the channels listed under "Known gaps" below, in the browser version
  named there. The same channel in another browser, or a further channel of the
  same kind, is in scope.

## Things worth knowing

- Financial data is sensitive. Please keep it out of issues, logs and reports.

### Who runs where

| Plugin | Where its UI runs | Trust |
| --- | --- | --- |
| Insights, Spending Trends, Upcoming, Forecast, Debt payoff, Reports, Budgets, Import CSV | A sandboxed frame | Confined to its grants (below) |
| A third-party plugin an operator has added | A sandboxed frame, always | Confined to its grants (below) |

**Today no bundled plugin runs in the app's own page: all eight run in sandboxed
frames.** Which plugins may run in the page is decided by the host, never by a
manifest, through a list of bundled plugin ids (`IN_REALM_PLUGIN_IDS` in
`apps/api/src/plugins/bundled.ts`), and that list is empty today. The code that
would load a listed plugin into the page has not been removed; nothing in the
image uses it, a manifest cannot ask for it, and a plugin served from another
origin has no path into it. A plugin on that list would be fully trusted: in the
app's own origin, with the signed-in user's access to the whole API, and neither
its manifest's `requiredTables` nor the `x-wickermoney-plugin` header would be a
boundary for it. A release that listed one would say so here.

### What the isolated runtime protects

An isolated plugin's UI runs in an `<iframe sandbox="allow-scripts">` whose
document carries its own content security policy. It has no access to the app's
cookies, storage or DOM, and script in the frame cannot make network requests of
its own (`fetch`, XHR, WebSocket and beacons are blocked by the frame's policy;
the browser has a few other ways to send a request, listed under "Known gaps").
Its only way to reach your data is a message channel to the host, which checks
each request against the plugin's grants and forwards it with a plugin-specific
token. The server gives that token nothing but a few read-only aggregate routes
for the tables the manifest lists, and the plugin's own `/p/<id>/` routes. Every
other route, including sign-in, refresh, export, erase and plugin management, is
refused for it. A hostile-plugin test suite attempts about 170 escapes (it
includes the staged CSV upload routes of Import CSV), a separate phase attacks
the `download`, `notify` and `closing` messages, and a remote-origin test
drives a real build through the integrity pin, in Chromium on every pull request.

This is the same frame and the same broker for every plugin, bundled or not: a
bug or a compromised dependency in the front end of Budgets or Import CSV is held
to that plugin's own routes and the table reads its manifest lists, not to the
signed-in user's whole session.

Besides data requests, a frame can send the host a few other messages. None of
them changes the frame's sandbox or its content security policy.

- **Save a file (`download`).** Only a plugin that ships in the image can ask
  (today only the Reports plugin's Share view does); the same message from any
  other plugin is refused with `grant_denied`, and no manifest field or
  permission changes that. A frame cannot download by itself: its sandbox does
  not allow downloads. The host saves a file only when the browser reports a
  recent click or key press and the plugin's frame is the page's active element.
  The file must be txt, csv, json, png, jpg or pdf, at most 5 MiB, one per
  5 seconds per frame, and the host checks the bytes against the type, chooses
  the file name (the extension of the checked type), starts the browser's own
  download, and shows "Saved <name> from <plugin>". Never HTML or SVG. See "What
  it does not protect" for the limit of the click check.
- **Show a toast (`notify`).** Needs the `notify` permission in the plugin's
  manifest. The text is plain, at most 200 characters, shown as "<plugin name>
  plugin: <text>", with no link, button or callback, at most 3 in a burst and
  then about one every 3 seconds per frame, and at most two visible per plugin.
  A third-party plugin can use it, and the owner is told when a plugin that asks
  for it is switched on. No bundled plugin declares it today.
- **Hear that it is closing (`closing`).** The host sends this to a frame; a
  frame cannot send it. It is best effort, so a plugin can release what it holds
  on the server. After sending it the host answers only the frame's `request`
  and `cancel` messages, for one second.
- **Themes.** A plugin manifest may declare colour themes. A theme is data: only
  a fixed set of `--wm-` colour and length tokens, each with a plain colour or
  length value (or a reference to another token of the same kind), no CSS and no
  `url()`. The API validates it, the web app validates it again before listing
  it, and the host applies it as custom properties on the page. A frame is not
  given a way to restyle the host. No bundled plugin contributes a theme today.

### What it does not protect

- **Server-side plugin code stays first-party.** A plugin's own endpoints,
  scheduled work and exporters run in the API process, and nothing here can
  contain that. They are refused for any plugin that is not in the image. The
  per-plugin PostgreSQL role is a guardrail for the bundled plugins' server code,
  not a sandbox: the query runner reads SQL text, so a crafted statement (a `DO`
  block that builds `RESET ROLE` at run time, for instance) can return to the
  application role and lose the manifest's table limits. Row-level security still
  holds: such a statement reads no other user's rows. A report of that is a known
  limitation, not a vulnerability.
- **A page frame can draw over its own page.** While a plugin page has a modal
  dialog open, the host lifts the page's frame over the visible part of the
  content area so the dialog fills the window. The frame asks for that with a
  message and the host does not check that a dialog is open, so a hostile page can
  ask for it, rate limited, and draw over the rest of the content area. The lift
  never covers the navigation or the phone's top bar, ends when the frame says it
  is done, goes away or the person leaves the page, and a widget frame's request is
  ignored. It gives the frame no new access to data.
- **The host trusts a plugin's own frame-side code with that plugin's own data.**
  A frame can call every route of its own plugin (`/api/v1/p/<id>/`) as well as
  read the tables its manifest lists. For a bundled plugin that is real power:
  the Budgets frame can change budgets, and the Import CSV frame can analyze,
  import and undo imports for the signed-in user. The sandbox keeps a compromised
  frame to those routes and reads and no further; it does not make the bundled
  plugins' own code untrusted. They ship in the image and are reviewed with the
  rest of the application.
- **A plugin keeps what it is granted.** A plugin can read what its grants allow
  and what the host tells it about the session (the user's email and id). The
  grant, not the sandbox, limits what it can learn. Two bundled plugins have wide
  grants today, all read-only. Debt payoff reads `accounts`, `transactions`,
  `transaction_splits`, `categories` and `recurring_items` (which brings the
  recurring legs and occurrences tables) to estimate a debt's balance from the
  payments you record. Reports reads `transactions`, `transaction_splits`,
  `categories`, `accounts` and `recurring_items`, the widest read surface of a
  bundled plugin. Neither can write a `core` table; each writes only its own
  tables; neither can read `category_rules`, another plugin's tables, or the
  users, sessions and settings tables. These are reads by the plugin's own
  server code, under the per-plugin role described above (a guardrail, not a
  sandbox), and its frame gets what the plugin's own routes return, such as
  merchant names, purchase amounts, account names and balances, plus the core
  aggregates its grants allow. Row-level security still keeps all of it to the
  signed-in user's own rows.
- **A file save can follow a click elsewhere on the page.** The `download` check
  uses the browser's record of a recent click or key press and that the
  plugin's frame is the page's active element. The browser does not say which
  frame was clicked, so a bundled plugin's frame that waits for a click you make
  somewhere else on the page, then takes focus and asks within the browser's
  activation window (about 5 seconds), can still save a file; the hostile suite
  pins this outcome in Chromium. What it can save is limited as above (type,
  size, bytes, rate, a name the host picks), and a stricter check that would
  close it is built and tested but not turned on. It is why `download` is for
  bundled plugins only: allowing it for any other plugin is conditional on that
  stricter check or a confirmation dialog.
- **Known gaps** (observed in Chromium 141; WebKitGTK 2.52 was checked for the
  last one only; Firefox and Safari have not been tested). The frame's content
  security policy does not cover every way a browser can send a request. A
  malicious plugin can still cause some requests and read nothing back from them.
  - `<link rel=prerender>` and WebRTC (STUN and TURN) reach an address the plugin
    chooses, and can carry what the plugin holds in the URL or the TURN username.
    Still open, because Chromium 141 has no control that closes them. Tried and
    measured: a `Permissions-Policy` header and the iframe `allow` attribute (set
    to none for every one of the 77 features that browser lists, and an empty
    `allow`), `Cross-Origin-Embedder-Policy`, `Cross-Origin-Opener-Policy` and
    `Cross-Origin-Resource-Policy`, and the CSP directives `webrtc`,
    `prefetch-src` and `navigate-to`, which Chromium does not implement. Speculation
    rules are not a route: the frame's `script-src` refuses an inline rules script,
    and Chromium ignores speculation rules in a frame. Removing
    `RTCPeerConnection` from the frame's script does not hold either, because a
    plugin can create a fresh `about:srcdoc` frame that has its own copy.
  - A sandboxed frame can navigate itself to a URL on the app's own origin that
    the page's frame policy allows. In Chromium 141 that request carried none of
    the user's credentials and returned nothing to the plugin. In WebKitGTK 2.52
    the same navigation carried a `SameSite=Strict` cookie. Do not assume either
    result for another browser. Limiting the page's `frame-src` to the frame
    document's path stops the request in Chromium 141, but it is not shipped: it
    needs the server to know the exact address the browser used, and a wrong guess
    would stop every plugin frame.

  These are known limitations, not vulnerabilities, until they are closed. A
  report that one of them behaves differently in another browser, or of a further
  channel of the same kind, is in scope and welcome.
- **Newness.** The boundary is new code. The broker and the token path have not
  been through an independent security review.

### Third-party plugins

**Status: experimental.** Loading a third-party plugin is opt-in and off by
default. The broker and token path behind it, which every bundled plugin's UI
also uses, have not been independently reviewed.

There is no install flow, no catalog and no signing. The only way to add a
third-party plugin is for the operator to do it by hand:

1. Put the plugin's build on an https origin and list that origin in
   `PLUGIN_REMOTE_ORIGINS` (empty by default; with it empty, nothing changes).
2. Copy its manifest, with an `integrity` map of Subresource Integrity values for
   every file of the build, into the directory named by `PLUGIN_MANIFEST_DIR`, and
   restart the API.
3. Switch the plugin on as an owner, in Settings. It starts off, and the app asks
   you to confirm before it turns on. The dialog names the origin it loads from and
   the tables it is granted, and repeats what this section says about the frame,
   the missing server-side code and the known gaps. The question is in the
   Settings page only; a request sent straight to the API does not ask.

A third-party plugin gets no server-side code, no storage and no scheduled work.
It can read only the read-only core aggregates (eight routes) for the tables its
manifest lists.

The integrity pin makes the browser refuse a file whose bytes differ from the
ones you pinned. It covers only the files it lists, not stylesheets, and is only
as good as the place you took the hashes from: take them from the build you
reviewed, not from the server that will serve it. It does not tell you the code
is safe; read it before you pin it. The origin must answer with cross-origin
headers, and listing an origin means trusting it to serve what you pinned and
nothing it chooses later.

Treat a third-party plugin as code you have chosen to run inside a cage that has
known gaps (above), not as code that is safe to run. A plugin that is granted
your transactions can send them to another server through those gaps. If you
would not give it the aggregates it asks for, do not add it.
