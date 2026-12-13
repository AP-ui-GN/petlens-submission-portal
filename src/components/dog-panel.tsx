"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type DogDraft = {
  clientRef: string;
  label: string;
  breed: string;
  claimedDogPublicId: string;
};

export function DogPanel({
  dogs,
  onChange,
}: {
  dogs: DogDraft[];
  onChange: (dogs: DogDraft[]) => void;
}) {
  function addDog() {
    onChange([...dogs, { clientRef: crypto.randomUUID(), label: "", breed: "", claimedDogPublicId: "" }]);
  }
  return (
    <section className="border border-line" aria-label="Dogs">
      <div className="border-b border-line px-4 py-4">
        <h2 className="text-sm font-semibold text-navy">Dogs in this submission</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Each dog stays separate. A claimed Dog ID is saved for an administrator to confirm. It is not linked automatically.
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
                onChange={(event) => onChange(dogs.map((item) => (item.clientRef === dog.clientRef ? { ...item, label: event.target.value } : item)))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`dog-breed-${dog.clientRef}`}>Breed reported</Label>
              <Input
                id={`dog-breed-${dog.clientRef}`}
                value={dog.breed}
                onChange={(event) => onChange(dogs.map((item) => (item.clientRef === dog.clientRef ? { ...item, breed: event.target.value } : item)))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`dog-claim-${dog.clientRef}`}>Claimed Dog ID</Label>
              <Input
                id={`dog-claim-${dog.clientRef}`}
                value={dog.claimedDogPublicId}
                placeholder="DOG-000001"
                onChange={(event) =>
                  onChange(dogs.map((item) => (item.clientRef === dog.clientRef ? { ...item, claimedDogPublicId: event.target.value } : item)))
                }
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
