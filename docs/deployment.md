# Deployment

Use the [Blood operations and recovery runbook](../board-blood/cutover.md).
The root build, preview and test commands never deploy. The live gateway,
private app, processor, storage and queue are distinct resources. Keep their
actual names, config files, secrets and backups out of Git.

1. Run `pnpm validate:merge` and review the diff. Preview and staging are not
   production configurations. Use a separate database, bucket, queue, processor
   and OAuth grant for each environment.
2. Compare the protected configuration with the intended live bindings. Verify
   Google redirects to the exact HTTPS app origin plus `/callback`. Preserve the
   configured draft namespace across releases. Check the [processor build](../board-codec/README.md).
3. Obtain deployment approval. Record versions and recovery points before
   changing anything. Release only the affected services. The public gateway
   uses a service binding, not a redirect to a public app or media hostname.
4. Check [runtime behavior](runtime-testing.md), account continuity and job
   progress. Never repoint a writable site at an old database snapshot.
