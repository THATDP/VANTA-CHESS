// GitHub Pages is a static host: this route is emitted as a static health file.
// The online backend health is checked against Supabase by the online client.
export const dynamic = "force-static";

export async function GET() {
  return Response.json({ ok: true, runtime: "static" });
}
