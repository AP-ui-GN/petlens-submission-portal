# Researcher workflow

A researcher opens the public form, completes the research details, then reviews the files and consent before anything is finalized.

## What the form collects

- Name, email, organization, research field, and required notes describing the dog, the files, and the videos.
- One or more dogs. Breed and other details can be left unknown.
- One drop zone. Videos, ZIP datasets, and documents are classified from the file. A ZIP is opened on the server. Each entry keeps its own identity, including two entries with the same filename.
- The current consent text. The browser sends the accepted flag, the version id, and the SHA-256 of the body the researcher saw.

Usage permission codes are not supplied. The review step says that, and the stored code is `not_provided`. That does not grant dataset access.

## After submit

The response shows `PL-YYYY-NNNN`. A second submit from the same browser session returns that same id. A file that fails stays listed. Retry sends that file again and does not replace a file Google already stored with different bytes.

The researcher does not receive a Drive link, a service-account key, or a dataset token.
