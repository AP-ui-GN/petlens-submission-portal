# Source repository audit

Reviewed https://github.com/AP-ui-GN/Petlens as reference only. Nothing from that repository was copied into this app, and that repository was not modified.

The source project is a consumer movement-observation beta. The web client stores pet profiles and analyses in `localStorage` (`artifacts/silverpaws-beta/src/lib/storage.ts`). The README states that the beta does not use a shared database. `lib/db/src/schema/index.ts` exports an empty Drizzle schema. Identifiers are created in the browser:

```ts
export function makeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
```

A pet record is a name, species, breed, age, weight, notes, and a browser id. Age and weight are optional strings validated as positive numbers when present (`artifacts/silverpaws-beta/src/lib/pet-form.ts`). An analysis stores a filename, measurements, and a separate plain-language observation. Null measurement fields are absent values, not zeroes. Records marked `demo` are kept out of saved history.

There is no organization, invitation, project, batch, consent-permission, or staff-review model. There are no `OWN-###`, `DOG-###`, `PL-VIDEO-###`, or `SUB-###` identifiers. The API contract describes gait analysis, not institutional submission. The interface is a consumer pet app (dark teal panels, local pet profiles, analysis history). That visual system and the pnpm workspace, Python gait pipeline, mobile client, and training reports were not brought over.

The current portal does not copy that product. It keeps two ideas: a blank field stays blank, and a filename is shown as the file was named. The app asks for a name, email, and organization, then lets the person select videos. Those files stay in the browser. Storage is not connected.
