# Xareable workspace drafts MCP

This local STDIO server uses the same authenticated company workspace API as Xareable Posts. It supports single-image and carousel drafts from exported Codex ImageGen artwork. Carousel support requires a Xareable API with workspace carousels enabled.

## Install and configure

Run `npm ci --ignore-scripts` in this directory with Node.js 22 or newer. Start the server with `node server.mjs`. Supply a current Xareable user access token to the MCP process through the host's secure environment as `XAREABLE_ACCESS_TOKEN`. Use an account that belongs to the intended workspace. The app enforces workspace membership and roles on every request. Refresh the session outside this MCP when the token expires.

For Codex, put the following entry in the local MCP configuration and replace the paths with the checkout and staging directory. Forward the token by environment variable name. Keep its value out of the configuration, shell history, logs, and repository.

```toml
[mcp_servers.xareable]
command = "node"
args = ["C:/path/to/xareable/tools/mcp/server.mjs"]
env_vars = ["XAREABLE_ACCESS_TOKEN"]

[mcp_servers.xareable.env]
XAREABLE_WORKSPACE_SLUG = "simulagol"
XAREABLE_ARTWORK_DIR = "C:/path/to/instagram-artwork"
```

The Xareable origin defaults to `https://xareable.com`. `XAREABLE_API_ORIGIN` accepts a loopback origin for local testing. The server follows the normal Xareable upload flow, using a signed storage URL or the app's authenticated upload fallback. Storage URLs may be publicly retrievable even while the post is a draft. Stage only material cleared for that destination.

## Review workflow

1. Use `get_workspace` to verify the company and role, then `list_posts` to check active drafts and publication status. Use the returned cursor to continue when present.
2. Stage each final PNG, JPEG, or WebP, up to 5 MB, in the artwork directory. Call `upload_artwork` with each basename and keep the returned URLs.
3. Call `save_draft` with action `create`, a new UUID, the caption, and `image_url`. For a carousel, send 2 to 10 distinct URLs in `image_urls` in slide order. Use the first URL as `image_url`. If the response is uncertain, check the list first and retry with the same ID and payload. When using action `update`, keep the current cover and omit `image_urls` to preserve the existing slides. Pass `image_urls: null` to clear the carousel.
4. Read back with `list_posts` and verify the caption, the cover, the slide order, and the publication status. Scheduling and Instagram dispatch stay in Xareable's approved publication workflow.

## Verification

Run `npm test` to use the official SDK client against the local STDIO server and a simulated workspace API. The fixture exercises both storage modes, single-image and carousel draft retries and edits, pagination, and expected failures. Run `npx @modelcontextprotocol/inspector --cli node server.mjs --method tools/list` to inspect the tool contract from a separate client. The scenarios in `evals.xml` can be used for an operator or agent evaluation. A mock pass is evidence for the local MCP contract. Production access requires an authorized workspace session.
