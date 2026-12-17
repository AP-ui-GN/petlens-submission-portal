# Data classification

Implemented in `src/lib/research-files.ts` and `src/lib/magic.ts`.

| Class | Extensions | Content check | Where it is stored | Review |
| --- | --- | --- | --- | --- |
| Video | `.mp4`, `.mov`, `.avi` | MP4 and MOV must contain `ftyp` in the first 64 bytes | `Videos/`, stored name `VID-…__original` | `review_status`, then a Drive move |
| Document | `.pdf`, `.doc`, `.docx`, `.txt`, `.csv`, `.xls`, `.xlsx`, `.ppt`, `.pptx` | PDF must start with `%PDF` | `Documents/`, stored name `DOC-…__original` | No separate document approval job |
| Archive | `.zip` | ZIP magic, path checks, entry count, expanded size, depth, compression ratio | `Dataset/`, stored name `ARC-…__original` | Not a video. Entries are classified on their own |
| Rejected | Anything else, empty files, bad magic, unsafe ZIP entries | The entry is not stored | Nowhere | The error is returned to the researcher |

The browser MIME type is not trusted. Size limits come from `src/lib/limits.ts` (default 1 GiB per file, 8 GiB per submission). Original bytes are not transcoded.

MKV is not accepted. Adding it needs a content check and a product decision.
