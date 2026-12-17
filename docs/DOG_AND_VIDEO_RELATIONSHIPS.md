# Dogs and videos

```
organization
  researcher
    submission (PL-YYYY-NNNN)
      dog_entry → dog (DOG-…)
      video (VID-…) optional dog_entry_id
      document (DOC-…)
      archive (ARC-…)
        extracted video or document via source_archive_id
```

A dog id is a database row, not the name the researcher typed. `applyDogPlan` creates one dog per new entry in a submission. A claimed Dog ID is stored as a candidate. An administrator confirms the link. The claim does not merge dogs by itself.

A video belongs to a dog only when `videos.dog_entry_id` is set. Unassigned videos stay on the submission with dog `none`. The same dog can have many videos. The name `walk.mp4` is not an identity.

Recording date, surface, camera angle, gait, and slow motion use a status of `provided`, `unknown`, `not_provided`, or `not_applicable`. Unknown is not filled in. Sex is not collected.

Documents are not required to have a dog. The current document row has no dog column. A document belongs to the submission.
