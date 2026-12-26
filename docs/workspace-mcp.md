# Xareable workspace MCP

The remote Streamable HTTP MCP endpoint is `https://xareable.com/api/mcp`. Each connection is tied to one company workspace and one member. Read-only connections can check the workspace and list active posts and drafts. With explicit draft-write access, workspace owners, managers, and creators can also upload artwork and videos and create or edit drafts. Publishing is a third, separate permission. It is off by default, it is off for every connection created before it existed, and only roles that can publish in the app (owners, managers, and creators) can grant it.

| Permission | Tools |
|---|---|
| Always | `get_workspace`, `list_posts` |
| Uploads and draft changes (`can_write`) | `save_draft`, `upload_artwork`, `upload_video` |
| Publishing (`can_publish`) | `list_publish_targets`, `publish_post`, `check_publication` |

## Claude

In Claude, open **Customize → Connectors → Add custom connector** and enter the MCP URL. Choose OAuth and use Claude's published client identity or automatic registration. Then connect, sign in to Xareable, select the company, and allow the desired permissions. For Claude Code, run `claude mcp add --transport http xareable https://xareable.com/api/mcp`, then use `/mcp` to authenticate.

[Claude custom connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## Codex

```sh
codex mcp add xareable-remote --url https://xareable.com/api/mcp
codex mcp login xareable-remote
```

The name `xareable-remote` can coexist with the earlier local `xareable` entry. If needed, the CLI can use `--oauth-client-registration dcr` on login to use dynamic client registration. Finish consent in the browser and open a new Codex chat to load the tools.

[Codex MCP setup](https://developers.openai.com/codex/mcp)

## Hermes on Xmail

1. Open **SimulaGol → Settings → MCP**, name the key `Hermes`, and enable uploads and draft changes. Enable publishing only if Hermes should publish after an approval in the conversation. An existing key cannot be upgraded: create a new one, replace it on the host, and revoke the old one. Copy the key at creation. It does not expire: it stops when it is revoked or when its member loses the role. Revoke it from the same screen when rotating or disconnecting the integration.
2. In the protected Hermes configuration on the Xmail host, add this entry under the existing `mcp_servers:` key. Keep the actual key out of Git, logs, and chat.

   ```yaml
   mcp_servers:
     xareable:
       url: https://xareable.com/api/mcp
       headers:
         Authorization: "Bearer <SIMULAGOL_MCP_KEY>"
       timeout: 200
   ```

3. From a normal Telegram conversation with Hermes, use `/reload-mcp`. On the Xmail host, run `docker exec -u hermes hermes hermes mcp test xareable`. Call `get_workspace` in a normal Telegram session and confirm it returns `simulagol` with `can_write: true`. The Hermes one-shot mode `hermes -z` can lose remote tool registrations.
4. In that conversation, generate or select the artwork using Hermes's artwork workflow. For each image, call `upload_artwork` with its media type and byte length, then PUT the file bytes to the two-minute signed URL using the returned headers. Use the returned `image_url` after the PUT succeeds. The tool also accepts base64 data if signed storage is unavailable. Call `save_draft` with a stable UUID, caption, and cover URL. Show the artwork and caption in Telegram and wait for the owner's explicit approval. After approval, a key with publishing can follow "Publishing" below. Otherwise an authorized editor publishes from the company Posts in the app.

## Carousel drafts

Use `save_draft` with 2 to 10 distinct uploaded HTTPS URLs in `image_urls`, in slide order. Set `image_url` to the first slide. Reuse the same UUID and exact slide order when retrying a create. In an update, keep the current cover and omit `image_urls` to preserve the slide list, or pass `null` to clear the carousel. Use `list_posts` to read back the saved cover, slide order, and publication status.

## Stories and reels

`save_draft` takes `format`: `feed` (default), `story`, or `reel`. The same choice exists in the company Posts editor.

| Format | Media | Notes |
|---|---|---|
| `feed` | `image_url`, or a carousel in `image_urls` | No video |
| `story` | One `image_url` or one `video_url` | The networks show no caption, so it stays as an internal note |
| `reel` | One `video_url`, and an optional cover in `image_url` | The cover is sent to Instagram only |

For a video, call `upload_video` with the media type and byte length, then PUT the MP4 or MOV (up to 300 MiB) to the 15-minute signed URL using the returned headers. Video upload needs R2 storage. Without it, use a public HTTPS `video_url`. Use a vertical 9:16 H.264 file: 3 seconds to 15 minutes for an Instagram reel, up to 60 seconds for a story or a Facebook reel. Xareable does not inspect the video. The network refuses an invalid one when it is published.

On an update, omit `format` or `video_url` to keep the saved value, or pass `video_url: null` to clear it.

## Publishing

1. Save the draft, show its exact media, caption, and format to the owner, and wait for explicit approval of that draft and its accounts.
2. Call `list_publish_targets` for the account ids, then `publish_post` with the draft id and the approved ids.
3. Call `check_publication` until the status is `published`, `partial`, or `failed`. Videos usually take minutes. `sending`, `submitted`, and `unknown` are not confirmations.

A draft is reserved in the database before anything is sent, so it is published at most once. Repeating `publish_post` returns the current status. A `failed` draft is final: save a new draft to try again. The reservation checks the permission, the key, and the member's role again, so a revoked key or a lower role stops it.

The approval rule is an instruction to the agent. The server cannot see the conversation, so grant publishing only to an agent that follows it.

## Deployment and verification

- Apply the workspace MCP, workspace carousels, workspace MCP carousels, post formats, and MCP publishing migrations in timestamp order (`20261210000000`, `20261210001000`, `20261210002000`, `20261225000000`, and `20261225001000`) to the intended database before deploying the server. Set `XAREABLE_MCP_ORIGIN` for staging or local development to its HTTPS origin or loopback HTTP origin. The default origin is `https://xareable.com`.
- The OAuth approval page reuses the existing Xareable sign-in. Google sign-in returns to the app origin and resumes consent in the same tab. If the browser blocks session storage, the direct consent URL has to be on the Supabase Auth redirect allow-list.
- Access tokens last one hour, and rotating refresh credentials last up to 90 days from authorization. The OAuth access, refresh, and Hermes key secrets are stored as hashes. Removing a member revokes their connections for that company. Role changes apply to active connections.
- The service supports the first-party metadata IDs and published callback rules for Claude, Claude Code, and Codex, plus dynamic client registration. It resolves those known client IDs from pinned records and never fetches a caller-supplied metadata URL.
- Run `npm run test:workspace-mcp` for the HTTP and PostgreSQL integration check. After staging deployment, verify a cold sign-in from Claude and Codex and a read-only `get_workspace` call with a separate Hermes key before testing an approved draft.
