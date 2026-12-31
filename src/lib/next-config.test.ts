import { expect, it } from "vitest";
import nextConfig from "../../next.config";

// A redirect() inside the dashboard's loading boundary answers 200 and then
// navigates in the browser, which cancelled requests such as sign-out.
it("redirects the legacy /dashboard page at the HTTP level", async () => {
  expect(await nextConfig.redirects?.()).toContainEqual({
    source: "/dashboard",
    destination: "/invitations",
    permanent: false,
  });
});

// The page listed real users' invitations without their opt-in (#26).
it("sends the retired public invitation list to the template catalog", async () => {
  expect(await nextConfig.redirects?.()).toContainEqual({
    source: "/undangan-terbaru",
    destination: "/templates",
    permanent: true,
  });
});
