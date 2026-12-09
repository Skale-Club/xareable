# Account-level generation providers

Settings > Info > AI generation controls the engine for the signed-in Xareable account. Existing accounts use the Xareable option by default, with the current server-side routing and billing. To try the OpenAI API option, select it, enter an API key from your own OpenAI API project, and save. The API project pays for its calls. Xareable records usage with a zero platform charge. Switching to Xareable preserves the encrypted key for later. Removing the key selects the default.

The choice applies to static posts, carousels, image enhancement, image edits and remakes, caption generation and caption remakes, and future Autopilot generation jobs. The request carries one account's choice through text planning, image generation, review, and caption repair. Video and transcription use their existing providers.

## Hosting and credentials

OpenAI's public Sign in with ChatGPT plan-sharing preview excludes image generation. The native Codex App Server sign-in is not permitted for a commercial or hosted service. The hosted OpenAI option uses the official API with a user-provided key. Eligible ChatGPT plans may include promotional API credits for a linked OpenAI API organization under separate API billing. Availability and the active credit balance are controlled by OpenAI.

- [OpenAI plan-sharing limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [Codex App Server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints)
- [API credits benefit for eligible subscriptions](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)

## Release setup

Apply `20261209000000_user_generation_settings.sql` in the deployment database and verify that `CREDENTIALS_ENCRYPTION_KEY` is configured. Keep the same encryption key across replicas and releases. The table has no browser access. The settings API reports the active provider, key presence, and feature availability. Without encryption, a new connection fails. If the selected key cannot be read, image and text calls stop before contacting a provider.

For a smoke test, use an isolated account and a deliberately authorized API key. Verify each provider using a static image with references and a caption, then test image edit, caption remake, and switching back. Check that a failed OpenAI connection reports an error without an OpenRouter call. Check that OpenAI API events have `billing_source: openai_api` and zero platform charge. Preview and production API calls can incur charges.
