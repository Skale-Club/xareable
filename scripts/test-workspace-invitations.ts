import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { workspaceInvitationOffers } from "../client/src/lib/workspace-invitations.js";
import type { WorkspaceSummary } from "../client/src/lib/workspace.js";

const owner = "a610bd75-f2d1-4f99-be44-c330c93bf2a7";
const personal: WorkspaceSummary = {
  id: "75cfa8bd-83a5-4499-af97-8c56db6f2838",
  kind: "personal", name: "Personal", slug: "personal", language: "en", timezone: "UTC", is_skale_club: false, role: "owner",
};
const studio: WorkspaceSummary = {
  ...personal, id: "32ba3758-4627-42d6-8d7b-9dc124c8529d", kind: "company", name: "Studio", slug: "studio", role: "creator",
};
const coast: WorkspaceSummary = {
  ...studio, id: "3e4240ff-c790-4929-a429-cfd75413d79d", name: "Coast", slug: "coast",
};
const invites = [
  { id: "46b53bbf-a172-4ad9-b79f-03ef4a50f53d", workspace_id: studio.id },
  { id: "2ebd6981-c275-4a34-bbc1-c7a53a103df7", workspace_id: coast.id },
];
const oldInvite = { id: "f035935b-fceb-4cd9-b504-42ad0217357a", workspace_id: studio.id };
assert.deepEqual(workspaceInvitationOffers(invites, [personal, studio, coast], [], personal.id).map(offer => offer.workspace), [studio, coast]);
assert.deepEqual(workspaceInvitationOffers(invites, [personal, studio, coast], [], studio.id).map(offer => offer.workspace), [coast]);
assert.deepEqual(workspaceInvitationOffers([...invites, oldInvite], [personal, studio], [invites[0].id]), []);

const origin = "https://workspace-invitations.invalid";
process.env.SUPABASE_URL = origin;
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";

const http = globalThis.fetch;
let rpcCalls = 0;
let confirmed = false;
let wasAccepted = false;
let failAcceptance = false;
let failReceiptRead = false;
let memberships: string[] = [];
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  assert.equal(url.origin, origin);
  if (url.pathname === "/auth/v1/user") {
    return Response.json({ id: owner, email: "Fixture@Example.invalid", email_confirmed_at: confirmed ? "2026-12-29" : null });
  }
  if (url.pathname === "/rest/v1/profiles") return Response.json({ id: owner, is_admin: false });
  if (url.pathname === "/rest/v1/rpc/accept_workspace_invites") {
    assert.deepEqual(await request.json(), { p_user_id: owner, p_email: "fixture@example.invalid" });
    rpcCalls++;
    if (failAcceptance) return Response.json({ message: "Fixture database error" }, { status: 500 });
    if (wasAccepted) return Response.json(0);
    wasAccepted = true;
    memberships = [studio.id, coast.id];
    return Response.json(2);
  }
  if (url.pathname === "/rest/v1/workspace_invites") {
    assert.equal(url.searchParams.get("email"), "eq.fixture@example.invalid");
    assert.equal(url.searchParams.get("accepted_at"), "not.is.null");
    if (failReceiptRead) return Response.json({ message: "Fixture receipt read error" }, { status: 500 });
    return Response.json(wasAccepted ? invites : []);
  }
  assert.equal(url.pathname, "/rest/v1/workspace_members");
  assert.equal(url.searchParams.get("user_id"), "eq." + owner);
  return Response.json(memberships.map(id => ({ workspace_id: id })));
};

const { default: workspaces } = await import("../server/routes/workspaces.routes.js");
const app = express();
app.use(express.json(), workspaces);
const server = app.listen(0, "127.0.0.1");

try {
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const accept = () => http("http://127.0.0.1:" + address.port + "/api/workspaces/accept-invites", {
    method: "POST", headers: { authorization: "Bearer fixture-session" },
  });

  assert.deepEqual(await (await accept()).json(), { accepted: 0, invitations: [] });
  assert.equal(rpcCalls, 0, "Unconfirmed emails must not claim invitations");
  confirmed = true;
  failAcceptance = true;
  assert.equal((await accept()).status, 503);
  assert.equal(wasAccepted, false);
  failAcceptance = false;
  failReceiptRead = true;
  assert.equal((await accept()).status, 503);
  assert.equal(wasAccepted, true, "The retry must recover a prior acceptance");
  failReceiptRead = false;
  assert.deepEqual(await (await accept()).json(), { accepted: 0, invitations: invites });
  memberships = [coast.id];
  assert.deepEqual(await (await accept()).json(), { accepted: 0, invitations: [invites[1]] });
  console.log("PASS invitation offers, confirmed email, acceptance retry, receipt recovery and revoked membership");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}
