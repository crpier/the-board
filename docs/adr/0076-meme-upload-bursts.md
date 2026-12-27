# Allow bursts of meme uploads

The shared ten-per-hour bucket from [ADR 0017](0017-rate-limiting.md) and
[ADR 0020](0020-template-entity-and-backend-blind-creator.md) could interrupt
a single review session. Bursts let the optimizer share work across files, so
meme creation neither checks nor consumes a rate-limit token, including in the
Creator. A larger bucket would only move the interruption to a later file.

We accept the increased exposure to automated posting and processing costs.
Authentication, per-file validation and bounded phone handoffs still apply;
none is a throughput limit. Template saves retain a dedicated ten-per-hour
bucket and meme edits keep their thirty-per-hour bucket.
