# SimulaGol editorial queue

The official SimulaGol editorial account uses `/simulagol` to import a public news URL, edit the Portuguese caption, replace the illustration and publish to the configured Instagram account. The press screen can hand off the article URL. Existing publication state comes from Xareable's Zernio receipts and status synchronization. A source correction requires a new review. Failed deliveries can be retried against the same provider post, after rechecking the source.

## Enable

The newsroom belongs to the SimulaGol company workspace (slug `simulagol`, override with `SIMULAGOL_WORKSPACE_SLUG`). Since 2026-12-10 it needs no editor or account UUIDs.

1. Apply `supabase/migrations/20261208000000_simulagol_editorial.sql` through the deployment's normal database migration path.
2. In the SimulaGol workspace, connect Zernio and the official Instagram through Settings, Social. Owners and managers of the workspace can open `/simulagol`; drafts and the champion trigger are stored under the workspace creator, so every editor sees the same queue.
3. Posts are published through the workspace's Zernio connection as company posts, so each sent post also appears in the workspace Posts gallery with its publication status. When the workspace has exactly one Instagram account it is used; with more than one, set `SIMULAGOL_INSTAGRAM_ACCOUNT_ID` to the Zernio account id to use.
4. Deploy the Xareable build and the SimulaGol version with the article action and the championship feed filter. Confirm both public JSON paths and the Xareable queue while signed in as a workspace owner or manager.
5. In the queue, select **Prepare for review** for champions. Manual URL intake works while the trigger is off. The worker checks every five minutes on the long-running Xareable host. Enabling the trigger starts tracking newly published titles. Import older titles by URL as needed.
6. Review an official title post and an illustrated news post. Publish only from the intended account and only after the editor approves each post.

A send that Zernio refuses (4xx) is a confirmed failure: the attempt is discarded and the draft returns to review. A send without a provider answer stays pending; check Instagram and Zernio before sending a replacement.

## Automatic mode

Only champion posts can use Auto. Set `SIMULAGOL_AUTO_COMPETITIONS` to a comma-separated list of the exact public article competition values authorized for automatic posting, such as `cup`. Leave it empty during initial reviews. The mode requires separate confirmation in the queue. Older pending drafts keep manual review. Changing the mode back to Review stops new automatic claims, and previously submitted deliveries retain their status.

For illustrated news, use the published SimulaGol art or upload a PNG, JPEG or WebP up to 5 MB. The Xareable creator is available for preparing alternate artwork through its ordinary workflow. The queue itself does not call an AI provider or charge generation credits.

## Recovery

For an uncertain send with no provider receipt, check the Instagram feed and Zernio before attempting a replacement. The queue deliberately preserves the claim. A confirmed failed send returns to review from the queue (Tentar novamente) and can be published again. A held, withdrawn or revised article cannot be retried as the old post. Removing editors from the SimulaGol workspace, or turning the champion trigger off, stops intake and background preparation while retaining audit records.

Run `node --import tsx --test tests/simulagol-source.test.ts tests/simulagol-editorial.test.ts` and `npm run check` from the Xareable repository.
