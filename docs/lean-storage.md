# Local lean storage migration
Schema 6 preserves contract-5 requests and current records. Existing schema-5 databases remain supported; old schema-5-only binaries deliberately refuse schema 6.
Historical receipt IDs remain fenced. Existing accepted requests are never treated as new work if cold data is unavailable. One explicitly authorized corrupt receipt is retired with a visible no-replay fence. Other historical bytes remain in the verified compressed archive.
New receipts use lossless compressed JSON storage. Ordinary current-record reads and writes need no cold restore. Exact historical receipt/history/export access requires an explicit bounded restore; historical free-text search refuses incomplete physical-field results. Full diagnostics report incomplete when cold data is unavailable; quick checks do not certify historical health.
The archive manifest path is stored in receipt catalog entries. Keep it and its compressed archive. Run tools/restore-archive.py with --manifest, --target <manifest-directory>/archive-cache/restored.db, --max-bytes, --reserve-bytes and --explicit-restore only when historical access is required. Restore verifies full compressed and decoded hashes and identity, never restores automatically, and retains interrupted partials for reconciliation. Original archive corruption may still prevent specific historical reads; it is not hidden.
The migration preserves instance, epoch, latest revision, all current records and associations. The source database is retained as a rollback file until separately authorized cleanup. After new writes, rollback requires reconciling those writes; do not blindly swap back.

## Bounded diagnostic reports
Doctor still validates the complete selected scope. Reports bound ordinary issue samples to 128 KiB, individual details to 8 KiB, and large decision/handoff ID lists to 8 KiB each; the JSON data report stays below 256 KiB. `reporting.issue_count` and `issue_counts` count every finding, including grouped cold receipts. `issues_omitted` counts unsampled ordinary issues; the cold summary separately reports omitted receipt IDs. `reporting.lists` gives exact total/returned/omitted counts, and `fields_truncated`/`issue_details_truncated` disclose clipped details. Health and completeness use all findings, never just samples. Ordinary small reports preserve their existing values. This bounds report serialization, not the work or memory required for exhaustive SQLite/semantic validation. Human pretty-printing and the outer response envelope add overhead.

Existing `--quick` schema/metadata checks remain explicitly incomplete and cannot replace full validation. No timeout budget was increased by this hardening.

## Cache verification and interrupted publication
The explicit restore publishes a verified cache identity (size, modification time and file ID) with its checksum receipt. Readers check that identity before and after reading; a changed cache or older receipt without identity fails closed with `archive_restore_required`. These local generation checks detect ordinary mutation/replacement; they are not a cryptographic integrity check on each read or a security boundary against code running as the same user. Same-user code can alter SQLite rows in place and restore the original size/mtime/file ID; archive-pointer reads can then accept altered content. Treat the restored cache and its verification receipt as trusted local files. After suspected alteration, use explicit budgeted `--verify-existing`: its full checksum rejects changed bytes even when generation metadata was restored. Do not use cached history for consequential recovery until that verification succeeds. They do not silently hash or restore a multi-gigabyte archive during a read.

If a completed cache exists after interrupted receipt publication, run the same explicit restore command with `--verify-existing` and an adequate `--max-bytes`. It rehashes the existing target and checks metadata under the time budget, then atomically publishes its receipt, without decompressing again or overwriting database bytes. A mismatched target or different pending receipt remains untouched. A normal restore publishes its target exclusively; it cannot overwrite a competing target. Temporary partials from an interrupted restore remain for reconciliation. This is an opt-in recovery operation, not an automatic retry or request replay.

## Routine maintenance

Use lodestar doctor --storage to inspect allocated pages, reclaimable free pages, receipt storage, and inline, archived and eligible receipt counts. This read measures space without running a full integrity scan.

Run lodestar repack <new-directory> --db <source.db> to build a compact, independently verified candidate. It keeps the newest 256 inline receipts hot by default. --keep-receipts <n> changes that policy for the selected run. Older inline receipts taking at least 64 KiB are archived in bounded batches. Use --min-receipt-bytes to select smaller receipts when they account for the growth. Current records, receipts, associations, identity and logical revision are preserved. Receipt segments target up to 64 MiB of decoded row data. The report marks when another batch is available. Repack uses the current archive format so restore tooling and older schema-6 readers can still read the archive.

Keep the selected maintenance directory in place, including the manifests and compressed segments. ready.json gives the source identity and revision, verified candidate path, bytes before and after, and the exact restore inputs for each segment. Run the existing explicit restore only for the required segment. Its snapshot size is the value to use for --max-bytes. A retry whose history is offline remains fenced. The source database stays selected while the candidate is prepared. Before any operational replacement, quiesce writers and reconcile the current accepted source revision, archive availability and existing rollback procedure. Repack refuses an existing destination, retains partial evidence on interruption, and does not select or swap either image.

Large new receipts receive stronger lossless compression using the existing format. No size threshold causes ordinary writes to fail.

## When full historical replay is not needed

The current project and its relationships are separate from receipt before-images.
A settled receipt can become a small permanent fence: its original record ID,
revision and accepted request digest, with no historical text, field values or
archive path. Exact retries never re-run; different requests with that ID do
not match. An unavailable archive is **not** itself evidence of settlement.

For ongoing maintenance, run the read-only inline plan first, instead of
creating more lossless archives. The plan keeps the newest 256 inline receipts,
at least 30 days of history, all IDs named in a recovery journal, and references
from current records or associations. It checks full stored receipt semantics,
not age alone. Adding `--candidate <new-empty-directory>` constructs a separate
bounded, compact candidate without creating any new payload archive. It never
installs the candidate or changes the active database. It processes up to 1,024
receipts and 64 MiB of stored candidate input per batch. Existing installations
continue to work unchanged until their readers support the new fence and a
maintainer qualifies and promotes the change.

    node tools/settled-receipts.mjs inline --source DB --config INTERFACES_JSON

For an existing receipt batch, do not delete files based on their names.
The offline verifier checks compressed and decoded SHA-256s, ownership, every
row ID and encoded byte hash, committed revisions, and request identity. It
uses one temporary SQLite file at a time, refuses links, foreign/extra rows,
restored caches, unexpected file layouts, and requires explicit byte budgets.
Scratch space must fit the largest individual decoded segment (512 MiB maximum).
For indexed batches, every index header must exactly match current storage. No
historical request or project text is written to the proof. Keep that proof
locally with the maintenance job, never commit user-specific evidence.

    python tools/verify-settled-archives.py --source DB --batch OWNED_BATCH --scratch SCRATCH --output NEW_PROOF.json --max-compressed N --max-decoded N
    node tools/settled-receipts.mjs --source DB --config INTERFACES_JSON --batch OWNED_BATCH --proof NEW_PROOF.json --sha256 PROOF_FILE_DIGEST [--candidate NEW_DIRECTORY]

The second command plans or operates **only on a new candidate**, even with a
proof file that somebody edited. Never take proof or approval digests from
untrusted inputs. Candidate verification includes a second check of the active
store, all nonreceipt content and relations, unchanged receipts, recovery
journals, database identity and SQLite integrity. A segment shared by one
held receipt is kept in full. Normal receipt-based historical queries report
incomplete history for intentionally retired saves. Do not promise original
undo or response bytes once the payload is gone.

Promotion and physical collection are separate operations. Confirm all active
CLI/Loader/native readers understand the intentional state. Keep a transactionally
consistent rollback checkpoint. Replacement must be limited to plan-matched
receipts under a Lodestar-owned transaction. Old, retained backup database headers
must continue to resolve through the segment manifest; retain a small member-bound
retirement marker that a compatible reader can verify. Do not remove a compressed
file while a live header, unmatched backup reader, journal or restore job may
still need its bytes. A candidate on its own reclaims zero production bytes.
