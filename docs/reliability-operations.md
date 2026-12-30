# Xareable reliability and recovery

## Release

GitHub Actions is the only deployment trigger. Keep Coolify automatic push deployments off. Validate dev with the workflow, then fast-forward main. Production uses the private PostgreSQL 17 database and PostgREST, with R2 for media. The public site runs behind the existing Traefik proxy. The commands below assume the Xareable production host and an authorized release.

1. Verify a backup with the host recovery tool and rehearse pending SQL against an isolated restoration before the release. Apply the reviewed additive migrations in filename order with ON_ERROR_STOP, a lock timeout and a single transaction. Register versions in supabase_migrations.schema_migrations and notify PostgREST to reload. Keep the legacy columns during the rollback window.
2. GitHub builds a commit-tagged image. The release script sends one deploy request. Coolify supplies SOURCE_COMMIT to Compose at build time and runtime. Keep source commit availability enabled in this application. A missing token or unhealthy public revision fails the job. Never manually repeat an ambiguous deploy request without checking the queue.
3. Coolify starts its candidate with the private network and the only enabled in-process scheduler. The host timer observes this existing service. It cannot initiate a Coolify deployment. It keeps an independently running web copy of the last verified image while the main container is replaced. The web copy uses the same image ID, an internal network and XAREABLE_DISABLE_JOBS=true. No Docker socket or host ports are mounted into the web app.
4. The controller checks readiness and the Firebase Google handler before moving HTTPS traffic. It writes a dedicated Traefik file atomically, verifies the public route and restores the previous file if the checks fail. CI also requires two consecutive successful public checks for the exact revision. The previous web copy stays available for rollback. No automatic database rollback is attempted.
5. Host files are deployed explicitly from deploy/coolify. The two unit files belong in /etc/systemd/system and the Python scripts and daily wrapper in /root/xareable-move with root-only permissions. The timer must be enabled and running. Code pushes alone never install privileged host files. Check the service journal after updates.

### Rollback

Stop xareable-web.timer and wait for any in-progress controller invocation to finish. Validate that the replica named in /root/xareable-move/xareable-previous.yaml still passes readiness and Google callback checks. Copy that file to a temporary sibling in /data/coolify/proxy/dynamic with mode 0644 and atomically rename it to xareable-web.yaml. Verify the public revision. Roll the scheduler back separately through an approved Git revert and release. Keep the timer paused until the desired scheduler revision is confirmed. Preserve queues, billing entries and media during rollback. Do not replay publications or paid calls.

## Queues and incident checks

- Look at the admin dashboard operational alerts. Partial item failures count as failed cron runs. A completed scheduler invocation alone does not establish successful delivery. The dashboard polls while open. No third-party notifications are configured.
- Workspace receipts are leased in batches of ten. Polling performs provider reads only. A missing provider receipt stays unknown. Confirm the original account and its timeline before considering any new publication.
- For personal generation, one key admits one provider job. A ready checkpoint can be settled again without generating or uploading twice. A stalled job with no confirmed checkpoint needs operator review. Check provider records and retained media before taking further action. A new job key is a separate request.
- A purge and a restore compete for the same database row. Storage removal is asynchronous. Review unverified ownership and legacy URLs separately. Do not substitute a new bucket name into a legacy URL or clear the queue by timestamp.
- The daily backup wrapper uses the existing encrypted R2 uploader. Sunday runs also restore the downloaded object into a temporary PostgreSQL instance in memory on a disconnected network. The procedure checks account, profile, workspace and migration records plus index validity. Success times are stored in recovery_checks. Alerts appear after 36 hours without a verified backup or eight days without a successful restore. A database dump does not contain R2 media. Keep recovery key custody separate from the encrypted archive.
- On the production host, the recovery tool accepts --restore-only for today's existing UTC backup and --verify-restore to include verification after upload. The pre-release check uses --before-release and leaves the live database untouched.

## Billing remains closed

XAREABLE_STRIPE_MODE defaults to off. The UI hides payment actions and server routes reject purchases, portal access, automatic recharge, transfers and credit-generating webhooks. Provisioned keys alone do not enable payment. XAREABLE_COLLECT_OVERAGE is independent and defaults to false. Existing usage balances are retained.

Before any separate commercial launch, verify the plan and price mapping in a Stripe sandbox, test a complete checkout with test credentials in an isolated non-production environment, confirm provider webhook delivery, replay handling and an actual failed payment. Review historical overage balances with the owner before any automatic collection. Verify merchant and affiliate flows separately. Only an explicitly approved production launch may enable live mode. Never route test events into the production database.

The Stripe route uses the official SDK over raw bytes and the configured endpoint secret. The Zernio route uses the raw bytes and the configured per-connection or global secret. Missing or invalid signatures are refused before business processing. For signed invoice.paid deliveries the renewal transaction serializes by invoice and account. Unmapped renewals remain pending for retry. For overages, reconcile the persisted draft and exact line before settlement. Treat an expired unbound draft reservation as a manual review case.

## Tests

Run npm run check, npm test, npm run check:ui, npm run test:experience, npm run test:reliability, npm run test:rehearsal and python3 -B tests/test_release.py. The rehearsal requires Docker on Linux and uses ephemeral PostgreSQL and PostgREST with fictional users and a simulated Stripe gateway. The browser fixture runs through scripts/test-workspace-browser.mjs after a production build. No production credentials are required.
