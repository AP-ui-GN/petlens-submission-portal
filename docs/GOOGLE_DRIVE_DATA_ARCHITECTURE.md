# Google Drive data architecture

Date: 16 Dec 2026. This describes the code on `cursor/production-readiness-e680`. It is not a live listing of the Drive account.

## What exists in code

```
Petlens Dataset                         looked up by name, never created
  01 - Incoming Videos                  looked up by name or GOOGLE_INCOMING_FOLDER_ID, never created
    PL-YYYY-NNNN/                       created for one submission
      Videos/                           video files
      Documents/                        research documents
      Dataset/                          original ZIP archives
  02 - Approved Videos                  looked up by name only when a review job moves a video
  03 - Rejected Videos                  looked up by name only when a review job moves a video
```

Uploads never create `Petlens Dataset` or `01 - Incoming Videos`. If either is missing, the upload stops. Approval moves a video only when `02` or `03` already exists. A missing folder does not get created, and `organization_status` stays `failed`.

`04 - Dataset Information` and any later numbered folders are not written by this code. The design notes mention folders `01` through `07` as existing and untouched. This pass did not list them live, so their exact names beyond `01`, `02`, and `03` are not restated as observed facts.

Documents stay under the submission `Documents` folder. They are not moved into `02` or `03`. ZIP files stay under `Dataset`. Extracted videos and documents are separate records.

## Identity

Drive file ids are stored on `storage_objects.provider_object_id`. Videos, documents, and archives point at `storage_object_id`. The file name is a label. The database id is the identity.

A move keeps the same Drive file id. The review decision (`review_status`) and the move (`organization_status`) are separate columns.
