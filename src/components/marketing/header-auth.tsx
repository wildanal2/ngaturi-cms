import { ButtonLink } from "@/components/ui/button";
import { HeaderAuthSwitch } from "./header-auth-switch";

/**
 * Auth-aware CTA cluster for the marketing header. Both states render on
 * the server; only the tiny session check runs in the browser, so the
 * surrounding pages stay static / ISR and ship no auth client.
 */
export function HeaderAuth() {
  return (
    <HeaderAuthSwitch
      guest={
        <div className="flex items-center gap-2">
          <ButtonLink href="/login" variant="ghost" size="sm">
            Masuk
          </ButtonLink>
          <ButtonLink href="/login" size="sm">
            Buat undangan
          </ButtonLink>
        </div>
      }
      member={
        <div className="flex items-center gap-2">
          <ButtonLink href="/invitations" variant="ghost" size="sm">
            Undangan saya
          </ButtonLink>
          <ButtonLink href="/invitations/new" size="sm">
            Buat undangan
          </ButtonLink>
        </div>
      }
    />
  );
}
