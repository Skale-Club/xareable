# UI Explorer

A local gallery of Xareable's screens and shared components, adapted from the Xpot one. It shows the
real app with recorded fictional answers, on phone, tablet and desktop, without a server, a login or a
database. It is not part of the production build.

## Open it

```bash
npm run ui:explorer        # http://localhost:5194/ui-explorer/
npm run ui:explorer:open   # Windows: starts it hidden and opens the browser
```

`UI_EXPLORER_PORT` picks another port. It needs the installed packages and a Chromium, Chrome or Edge
(`UI_EXPLORER_CHROMIUM` points to a specific one).

- **Screens**: public, personal, company and admin pages, some also empty and loading.
- **Components**: the shared kit in `client/src/components`. What has no preview is listed as source only.
- **Tokens**: the colors in `client/src/index.css`. Try them on a preview; Save writes the file.
- **Files**: edits the real source. Every save checks that nobody changed the file and keeps a copy in
  `.local/ui-explorer/backups`.

## Keep it current

- New screen: add a line to `ui-explorer/catalog.mjs`, then record its answers.
- New shared component: add its name to `catalog.mjs` and an example to `ui-explorer/fixtures.tsx`.
- Record again after an API answer changes. It only accepts the local development stack:

```bash
node --env-file=.env ui-explorer/record.mjs http://localhost:3310
```

Answers and small copies of the pictures live in `ui-explorer/recorded`. Sign-in tokens are replaced
before saving. Never record real customer data.

## Checks

```bash
npm run ui:explorer:verify                # every preview at 17 widths; add a word to filter
npm run ui:explorer:check                 # types
npm run ui:explorer:test                  # the tool itself
```

`verify` needs the explorer running. It fails when a preview breaks or when anything scrolls sideways
between 320 and 1920 px, with scrollbars taking their real space. Run it after layout changes.

## Limits

The service answers only on this machine and refuses other sites. Previews refuse every change and
every request that was not recorded, so generating, publishing, paying and signing in do not work there.
