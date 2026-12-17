# Data organization test results

Date: 16 Dec 2026, America/New_York. Disposable database `petlens_test`. No live Drive or Sheets write.

| Check | Result |
| --- | --- |
| Stored name keeps the public id and the original name | Existing naming tests and `storedObjectName` |
| Two `walk.mp4` files stay distinct | Zip identity test and the browser submission test |
| ZIP entries record `source_archive_id` | Added to `tests/uploads/archive-retry.test.ts` and run with the suite |
| Unknown recording facts are not called missing | `tests/quality/recording-gaps.test.ts` |
| Owner sheet row keeps a foreign owner | `tests/sheets/workbook.test.ts` |
| Approve moves only into an existing `02` folder | `tests/review/organize.test.ts` |
| Admin search pages 50 rows and continues from the last id | `tests/admin/search.test.ts` with a page size of 1 |
| `npm test` after these edits | 85 tests, 41 suites, 0 failed, 0 skipped. About 2 minutes 51 seconds on 16 Dec 2026, `petlens_test`. `tsc --noEmit` passed before that run |

Live folder organization of `PL-2026-0001` was not performed.
