# SimulaGol editorial queue

The official SimulaGol editorial account uses `/simulagol` to import a public news URL, edit the Portuguese caption, replace the illustration and publish to the configured Instagram account. The press screen can hand off the article URL. Existing publication state comes from Xareable's Zernio receipts and status synchronization. A source correction requires a new review. Failed deliveries can be retried against the same provider post, after rechecking the source.

## Enable

1. Apply `supabase/migrations/20261208000000_simulagol_editorial.sql` through the deployment's normal database migration path.
2. Connect the official SimulaGol Instagram through Settings, Social, as the Xareable user who will review posts. Confirm that its active Instagram account row belongs to that user and matches the configured Zernio credential mode.
3. Set `SIMULAGOL_EDITOR_ID` to the editorial Xareable user UUID and `SIMULAGOL_INSTAGRAM_ACCOUNT_ID` to the connected Xareable `social_accounts.id` UUID. Configure these as private runtime settings. Without an editor UUID, the integration is disabled. Without an Instagram account UUID, the editor can prepare drafts.
4. Deploy the Xareable build and the SimulaGol version with the article action and the championship feed filter. Confirm both public JSON paths and the Xareable queue while signed in as the editor.
5. In the queue, select **Prepare for review** for champions. Manual URL intake works while the trigger is off. The worker checks every five minutes on the long-running Xareable host. Enabling the trigger starts tracking newly published titles. Import older titles by URL as needed.
6. Review an official title post and an illustrated news post. Publish only from the intended account and only after the editor approves each post.

## Automatic mode

Only champion posts can use Auto. Set `SIMULAGOL_AUTO_COMPETITIONS` to a comma-separated list of the exact public article competition values authorized for automatic posting, such as `cup`. Leave it empty during initial reviews. The mode requires separate confirmation in the queue. Older pending drafts keep manual review. Changing the mode back to Review stops new automatic claims, and previously submitted deliveries retain their status.

For illustrated news, use the published SimulaGol art or upload a PNG, JPEG or WebP up to 5 MB. The Xareable creator is available for preparing alternate artwork through its ordinary workflow. The queue itself does not call an AI provider or charge generation credits.

## Recovery

For an uncertain send with no provider receipt, check the Instagram feed and Zernio before attempting a replacement. The queue deliberately preserves the claim. A confirmed failed receipt can be retried from the queue. A held, withdrawn or revised article cannot be retried as the old post. Disabling the editor runtime setting stops intake and background preparation while retaining audit records.

Run `node --import tsx --test tests/simulagol-source.test.ts tests/simulagol-editorial.test.ts` and `npm run check` from the Xareable repository.
