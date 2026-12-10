# Xareable workspace drafts MCP

This local STDIO server uses the same authenticated company workspace API as Xareable Posts. It supports the workflow from an exported Codex ImageGen image to a workspace draft. It runs locally against the existing API and needs no Xareable deployment.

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
2. Stage the final PNG, JPEG, or WebP, up to 5 MB, in the artwork directory. Call `upload_artwork` with its basename and keep the returned URL. Uploading media and saving a draft are separate actions.
3. Call `save_draft` with action `create`, a new UUID, the caption, and the image URL. If the response is uncertain, check the list first and retry with the same ID and payload. Use action `update` with the original ID and the complete replacement caption and image URL. Use the current URL to keep the image in an edit.
4. Read back with `list_posts` and verify the caption, image, and publication status. The MCP exposes only workspace lookup, post listing, upload, and draft saves. Scheduling and Instagram dispatch stay in Xareable's approved publication workflow.

## Verification

Run `npm test` to use the official SDK client against the local STDIO server and a simulated workspace API. The fixture exercises both storage modes, draft retries and edits, pagination, and expected failures. Run `npx @modelcontextprotocol/inspector --cli node server.mjs --method tools/list` to inspect the tool contract from a separate client. The scenarios in `evals.xml` can be used for an operator or agent evaluation. A mock pass is evidence for the local MCP contract. Production access requires an authorized workspace session.
