import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontendConfig = await readFile("src/online/supabase.ts", "utf8");
const urlFallback = frontendConfig.match(/const SUPABASE_URL\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_URL\s*\?\?\s*"([^"]+)"/);
const keyFallback = frontendConfig.match(/const SUPABASE_PUBLISHABLE_KEY\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*\?\?\s*"([^"]+)"/);
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? urlFallback?.[1];
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? keyFallback?.[1];
assert(supabaseUrl && publishableKey, "public Supabase URL/key are not configured in the frontend");

const endpoint = new URL("/functions/v1/vanta-online", supabaseUrl);
const origin = "https://thatdp.github.io";
const request = (init) => fetch(endpoint, {
  ...init,
  headers: { apikey: publishableKey, origin, ...init.headers },
  signal: AbortSignal.timeout(20_000),
});

const preflight = await request({
  method: "OPTIONS",
  headers: {
    "access-control-request-method": "POST",
    "access-control-request-headers": "authorization, apikey, content-type, x-client-info",
  },
});
assert.equal(preflight.status, 204, `Edge CORS preflight returned HTTP ${preflight.status}`);
assert.equal(preflight.headers.get("access-control-allow-origin"), "*", "Edge CORS origin header is missing");
assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /POST/);
assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /authorization/i);
console.log("PASS live Edge Function CORS preflight: HTTP 204");

const get = await request({ method: "GET" });
const getResult = await get.json().catch(() => null);
assert.equal(get.status, 405, `GET returned HTTP ${get.status}: ${JSON.stringify(getResult)}`);
assert.equal(getResult?.code, "method_not_allowed");
assert.equal(get.headers.get("access-control-allow-origin"), "*");
console.log("PASS live Edge Function method guard: GET → HTTP 405 method_not_allowed");

const malformed = await request({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{",
});
const malformedResult = await malformed.json().catch(() => null);
assert.equal(malformed.status, 400, `Malformed body returned HTTP ${malformed.status}: ${JSON.stringify(malformedResult)}`);
assert.equal(malformedResult?.code, "invalid_body");
console.log("PASS live Edge Function JSON validation: malformed body → HTTP 400 invalid_body");

// Protected actions must validate a Supabase user token inside the function;
// verify_jwt=false means the gateway itself does not do this check.
const unauthenticated = await request({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "profile" }),
});
const unauthorizedResult = await unauthenticated.json().catch(() => null);
assert.equal(unauthenticated.status, 401, `Protected action returned HTTP ${unauthenticated.status}: ${JSON.stringify(unauthorizedResult)}`);
assert.equal(unauthorizedResult?.code, "unauthorized");
assert.equal(unauthenticated.headers.get("access-control-allow-origin"), "*");
console.log("PASS live Edge Function operation-level auth: profile without a user JWT → HTTP 401 unauthorized");

// Validation is reached before rate-limit/auth-user writes; this is a harmless
// deployed route check and intentionally creates no account or database row.
const invalidGuest = await request({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "create_guest", displayName: "A" }),
});
const guestResult = await invalidGuest.json().catch(() => null);
assert.equal(invalidGuest.status, 400, `Invalid guest returned HTTP ${invalidGuest.status}: ${JSON.stringify(guestResult)}`);
assert.equal(guestResult?.code, "invalid_display_name");
assert.equal(invalidGuest.headers.get("access-control-allow-origin"), "*");
console.log("PASS live Edge Function guest validation: HTTP 400 invalid_display_name; no account or database write");

const invalidRegistration = await request({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "register", username: "x", displayName: "x", password: "" }),
});
const registrationResult = await invalidRegistration.json().catch(() => null);
assert.equal(invalidRegistration.status, 400, `Invalid registration returned HTTP ${invalidRegistration.status}: ${JSON.stringify(registrationResult)}`);
assert.equal(registrationResult?.code, "invalid_registration");
assert.equal(invalidRegistration.headers.get("access-control-allow-origin"), "*");
console.log("PASS live Edge Function registration validation: HTTP 400 invalid_registration; no account or database write");
