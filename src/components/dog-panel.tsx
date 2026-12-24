"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type FieldStatus = "provided" | "unknown" | "not_provided" | "not_applicable";

export type DogDraft = {
  clientRef: string;
  label: string;
  breed: string;
  breedStatus: FieldStatus;
  ageMonths: string;
  ageStatus: FieldStatus;
  weightKg: string;
  weightStatus: FieldStatus;
  claimedDogPublicId: string;
  notes: string;
};

const STATUSES: FieldStatus[] = ["not_provided", "unknown", "provided", "not_applicable"];

export function DogPanel({
  dogs,
  onChange,
}: {
  dogs: DogDraft[];
  onChange: (dogs: DogDraft[]) => void;
}) {
  function addDog() {
    onChange([
      ...dogs,
      {
        clientRef: crypto.randomUUID(),
        label: "",
        breed: "",
        breedStatus: "not_provided",
        ageMonths: "",
        ageStatus: "not_provided",
        weightKg: "",
        weightStatus: "not_provided",
        claimedDogPublicId: "",
        notes: "",
      },
    ]);
  }
  function update(clientRef: string, patch: Partial<DogDraft>) {
    onChange(dogs.map((item) => (item.clientRef === clientRef ? { ...item, ...patch } : item)));
  }
  return (
    <section className="border border-line" aria-label="Dogs">
      <div className="border-b border-line px-4 py-4">
        <h2 className="text-sm font-semibold text-navy">Dogs in this submission</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Each dog stays separate. Unknown means the answer is not known. Not provided means the field was left blank. A claimed Dog ID is saved for an administrator to confirm.
        </p>
      </div>
      <div className="space-y-4 p-4">
        {dogs.map((dog, index) => (
          <div key={dog.clientRef} className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor={`dog-label-${dog.clientRef}`}>Label</Label>
              <Input
                id={`dog-label-${dog.clientRef}`}
                value={dog.label}
                placeholder={`Dog ${index + 1}`}
                onChange={(event) => update(dog.clientRef, { label: event.target.value })}
              />
            </div>
            <StatusField
              id={`dog-breed-${dog.clientRef}`}
              label="Breed reported"
              status={dog.breedStatus}
              value={dog.breed}
              onStatus={(breedStatus) => update(dog.clientRef, { breedStatus, breed: breedStatus === "provided" ? dog.breed : "" })}
              onValue={(breed) => update(dog.clientRef, { breed, breedStatus: breed ? "provided" : dog.breedStatus })}
            />
            <StatusField
              id={`dog-age-${dog.clientRef}`}
              label="Age in months"
              status={dog.ageStatus}
              value={dog.ageMonths}
              onStatus={(ageStatus) => update(dog.clientRef, { ageStatus, ageMonths: ageStatus === "provided" ? dog.ageMonths : "" })}
              onValue={(ageMonths) => update(dog.clientRef, { ageMonths, ageStatus: ageMonths ? "provided" : dog.ageStatus })}
            />
            <StatusField
              id={`dog-weight-${dog.clientRef}`}
              label="Weight in kg"
              status={dog.weightStatus}
              value={dog.weightKg}
              onStatus={(weightStatus) => update(dog.clientRef, { weightStatus, weightKg: weightStatus === "provided" ? dog.weightKg : "" })}
              onValue={(weightKg) => update(dog.clientRef, { weightKg, weightStatus: weightKg ? "provided" : dog.weightStatus })}
            />
            <div className="space-y-1.5">
              <Label htmlFor={`dog-claim-${dog.clientRef}`}>Claimed Dog ID</Label>
              <Input
                id={`dog-claim-${dog.clientRef}`}
                value={dog.claimedDogPublicId}
                placeholder="DOG-000001"
                onChange={(event) => update(dog.clientRef, { claimedDogPublicId: event.target.value })}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor={`dog-notes-${dog.clientRef}`}>Identifying notes</Label>
              <Input
                id={`dog-notes-${dog.clientRef}`}
                value={dog.notes}
                placeholder="Optional. Leave blank if none."
                onChange={(event) => update(dog.clientRef, { notes: event.target.value })}
              />
            </div>
          </div>
        ))}
        <Button type="button" variant="outline" onClick={addDog}>
          Add dog
        </Button>
      </div>
    </section>
  );
}

function StatusField({
  id,
  label,
  status,
  value,
  onStatus,
  onValue,
}: {
  id: string;
  label: string;
  status: FieldStatus;
  value: string;
  onStatus: (status: FieldStatus) => void;
  onValue: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select className="w-full border border-line bg-white px-2 py-2 text-sm" value={status} onChange={(event) => onStatus(event.target.value as FieldStatus)}>
        {STATUSES.map((item) => (
          <option key={item} value={item}>
            {item.replaceAll("_", " ")}
          </option>
        ))}
      </select>
      {status === "provided" ? <Input id={id} value={value} onChange={(event) => onValue(event.target.value)} /> : null}
    </div>
  );
}
