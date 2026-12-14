-- Placeholder Members — schema delta (PR1, design.md ADR-1)
--
-- Adds support for credential-less "placeholder" group members:
--   * `hashedPassword` becomes nullable — a placeholder User row has no
--     password because it has no login identity yet.
--   * `claimToken`/`claimExpires` mirror the existing
--     `passwordResetToken`/`passwordResetExpires` and `inviteToken`/
--     `inviteExpires` pairs — a single-use, hashed, expiring token that
--     lets the claimed person attach real credentials to this same row.
--   * The global `nickName` unique index is replaced with a partial index
--     scoped to credentialed rows (`email IS NOT NULL`). Unclaimed
--     placeholders may share a nickName with each other or with a real
--     account without a uniqueness conflict; two real accounts still
--     cannot share one. Prior art: `Period_groupId_key` already scopes a
--     unique index with a boolean predicate (`isCurrent: true`).
--
-- ROLLBACK NOTE (no separate runbook exists in this repo — this header is
-- the record): forward migration is zero-risk FOR DATA INTEGRITY — every
-- existing row has both email and hashedPassword, so the new partial
-- index admits exactly the same rows the old global index did. This does
-- NOT mean zero-risk for AVAILABILITY: DROP INDEX + a non-CONCURRENTLY
-- CREATE UNIQUE INDEX inside one transaction takes a brief write-blocking
-- lock on `User` while the index builds. Accepted as negligible at this
-- table's current size. This migration also carries non-index DDL
-- (DROP INDEX, ADD COLUMN, ALTER COLUMN ... DROP NOT NULL) that is better
-- kept atomic; using CONCURRENTLY would mean isolating the index creation
-- into its own migration file, splitting one logical schema change into
-- two. That split was not done here. Reverting this migration is
-- SAFE ONLY WHILE ZERO CREDENTIAL-LESS ROWS EXIST — restoring
-- `hashedPassword` to NOT NULL fails on any NULL row, and restoring the
-- global unique `nickName` index fails on any duplicate, which only
-- placeholder rows can create. Once a placeholder carries expense
-- history, this migration becomes EFFECTIVELY ONE-WAY: the row cannot be
-- deleted (`Expense.payer` has no `onDelete`, defaults to Restrict) and
-- no password can be back-filled for a human who never chose one.
-- Rollback at that point means per-placeholder manual data work, not a
-- migration revert. The safe emergency lever is always a CODE rollback
-- (revert the services, keep the columns) — never a schema rollback once
-- any placeholder has history.

-- DropIndex
DROP INDEX "User_nickName_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "claimExpires" TIMESTAMP(3),
ADD COLUMN     "claimToken" TEXT,
ALTER COLUMN "hashedPassword" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "User_claimToken_key" ON "User"("claimToken");

-- CreateIndex
CREATE UNIQUE INDEX "User_nickName_key" ON "User"("nickName") WHERE ("email" IS NOT NULL);
