import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { saveOwnedCoachApplicationContact } from "@/server/db/coaches/application-contact-repository";

export function saveFixtureContact(actor: AuthorizedActor) {
  return withActorDatabaseContext(actor, (tx) =>
    saveOwnedCoachApplicationContact(
      tx,
      {
        phoneNumber: "+493012345678",
        instagramUrl: null,
        facebookUrl: null,
        linkedinUrl: null,
      },
      0,
    ),
  );
}
