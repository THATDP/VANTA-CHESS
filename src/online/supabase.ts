import { createClient } from "@supabase/supabase-js";

// This is a publishable key, not a service/secret key. All table access is
// constrained by RLS; the service-role credential exists only in Edge Functions.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://uphhtcdhwppzoscdovzq.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ?? "sb_publishable_qf7tBxIXVvQdKkGb4iJaCQ_qyR6TbE6";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: "vanta.online.session.v1",
  },
  realtime: {
    params: { eventsPerSecond: 10 },
  },
});
