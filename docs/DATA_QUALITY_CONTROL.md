# Data quality control

`recordingGaps` in `src/server/services/quality.ts` reads statuses that are already stored. It does not invent a breed, date, or permission.

| Status | Meaning |
| --- | --- |
| `not_provided` | The researcher did not supply it. Listed as missing |
| `unknown` | The researcher said it is unknown. Not treated as missing |
| `not_applicable` | Does not apply. Not listed |
| `provided` | A value is stored. The check constraints require the value and the status to agree |
| `incoming`, `testing`, `on_hold` | Awaiting review |
| `organization_status` `organized` | The Drive move succeeded. Approval alone does not set this |

A missing dog or a missing optional field does not delete the video. The admin page lists the missing labels next to the video. Technical metadata comes from the `video.probe` job. If ffprobe fails, the job is retried and the video file is kept.
