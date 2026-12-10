# Account-level generation providers

Settings > Info > AI generation lists the engines enabled for the signed-in personal account. The Xareable platform option uses the current server-side routing and billing. To use an authorized OpenAI API option, choose it, enter an API key from your own OpenAI API project, and save. The API project pays for those calls. Xareable records usage with a zero platform charge. Switching to Xareable preserves the encrypted key for later. Removing the key resets the choice to the platform engine when it is enabled.

Set `GENERATION_OPENAI_BYOK_USER_IDS` to a comma-separated list of Auth user IDs to offer the OpenAI API key option. An unset or empty list grants no access. Key storage and its encryption key must also be available. The platform engine is enabled for everyone by default. Setting `GENERATION_PLATFORM_USER_IDS` restricts it to the specified Auth user IDs, and an empty value disables it for everyone. The API and image and caption execution enforce the same policy. When a selected engine is disabled, the account must explicitly choose another enabled engine before generating. Company workspaces require separately scoped credentials and generation records.

The choice applies to static posts, carousels, image enhancement, image edits and remakes, caption generation and caption remakes, and future Autopilot generation jobs. The request carries one account's choice through text planning, image generation, review, and caption repair. Video and transcription use their existing providers.

## Hosting and credentials

OpenAI's public Sign in with ChatGPT plan-sharing preview excludes image generation. OpenAI's Codex App Server docs also restrict native App Server authentication for commercial or hosted services. The installed Hermes agent on Xmail successfully generated an image using its separate native Codex backend with a ChatGPT OAuth credential, as recorded in the Xmail Journal. The Xareable web app has no supported Codex image-generation OAuth option.

- [OpenAI plan-sharing limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [Codex App Server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints)
- [Xmail Hermes verification](https://app.notion.com/p/431b7a6861218146bd14fcb4a820f2c6)
- [API credits benefit for eligible subscriptions](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)

## Release setup

Apply `20261209000000_user_generation_settings.sql` in the deployment database and verify that `CREDENTIALS_ENCRYPTION_KEY` is configured. Keep the same encryption key across replicas and releases. The table has no browser access. The settings API reports the active provider, key presence, and feature availability. Without encryption, a new connection fails. If the selected key cannot be read, image and text calls stop before contacting a provider.

For a smoke test, use an isolated account and a deliberately authorized API key. Verify each provider using a static image with references and a caption, then test image edit, caption remake, and switching back. Check that a failed OpenAI connection reports an error without an OpenRouter call. Check that OpenAI API events have `billing_source: openai_api` and zero platform charge. Preview and production API calls can incur charges.
