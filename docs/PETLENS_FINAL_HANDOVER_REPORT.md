# PetLens final handover report

Verdict: **NOT PRODUCTION READY**

The application now runs as an independent portal with local or R2 object storage, but production launch still depends on external R2 credentials, a production host, a tested restore of the new storage path, and a larger labelled video set for AI accuracy.

## A. Repository state

- Branch: `cursor/independent-platform-e680`
- Base commit before this work: `21e3d631876bc10470cb3b31d1aeef15edaa6779`
- Operational database `petlens` was not migrated. Submission `PL-2026-0001` was not modified.
- Migration `0021_independent_platform.sql` and `0022_ai_review_and_collections.sql` were applied to `petlens_test` only.

## B. Architecture

| Layer | Implemented choice |
|---|---|
| Frontend | Existing Next.js + TypeScript |
| Backend | Existing Next.js route handlers |
| Database | PostgreSQL |
| Storage | Cloudflare R2 via S3 API, local filesystem outside production |
| Jobs | Existing PostgreSQL job table and worker |
| Video | FFmpeg / FFprobe |
| AI | Local YOLOv5n ONNX + frame metrics |
| Auth | scrypt passwords and HTTP-only sessions |

## C. Storage

Google Drive and Sheets runtime modules were removed. Historical `gdrive` object rows remain in the operational database and are reported as unavailable historical references.

Direct browser uploads use presigned PUT for smaller files and S3 multipart for larger files. The default quota is 10 GiB.

## D. AI

The worker extracts frames and runs local inference. On the five labelled fixture clips, dog detection found the dog clip and did not fire on the non-dog clips (precision 1.0, recall 1.0 on that set). Dark, blurred, and short low-resolution clips were marked unusable. That set is too small for production accuracy claims. Camera angle and gait remain review suggestions.

Automated tests: 134 passed, 0 failed. Typecheck, lint, and `next build` succeeded. Browser checks covered the homepage split, owner conditional forms, researcher form, Data Center sign-in gate, and owner status page. Live R2, staging, and production tests were not run.

## E. Remaining blockers

1. **External credentials.** Production needs R2 account, bucket, and keys. Live R2 upload was not run.
2. **Infrastructure.** A container host for the web process and a separate worker process is not provisioned here.
3. **AI-model quality.** A larger manually labelled gait and camera-angle set is required before automatic high-confidence sorting can be trusted.
4. **Outstanding validation.** Disposable restore of the new object-storage path, live multipart recovery against R2, and browser end-to-end runs against a production-like host remain incomplete.
5. **Deployment.** This work was not deployed.

## F. Cost

Cloudflare R2 free tier, checked 26 Dec 2026: 10 GB-month storage, 1 million Class A operations, 10 million Class B operations, free egress. Confirm current prices before launch. 100 GB, 500 GB, and 1 TB exceed the free storage allowance and would be billed. Hosting, managed PostgreSQL, email, and monitoring costs depend on the chosen providers and were not purchased.
