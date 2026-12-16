import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const WHITE = "10000000-0000-4000-8000-000000000001";
const BLACK = "20000000-0000-4000-8000-000000000002";
const BYSTANDER = "30000000-0000-4000-8000-000000000003";
const GOTRUE_GUEST = "40000000-0000-4000-8000-000000000004";
const GOTRUE_APP_META = { provider: "email", providers: ["email"] };

let db: PGlite;

async function insertGuest(id: string, displayName: string) {
  return db.query(
    `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
     VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
    [
      id,
      `g${id.replaceAll("-", "")}@guests.vantachess.invalid`,
      JSON.stringify({ vanta_identity: "guest" }),
      JSON.stringify({ display_name: displayName }),
    ],
  );
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
      raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);

  const migrationUrl = new URL("../supabase/migrations/20261215204011_online_chess.sql", import.meta.url);
  const migration = await (await import("node:fs/promises")).readFile(migrationUrl, "utf8");
  // PGlite validates and executes the schema, triggers, RLS, and RPC functions.
  // Its WASM Postgres build does not implement logical publications, so the
  // Supabase-specific Realtime publication block is validated by source/CI only.
  const pgliteCompatibleSql = migration.replace(/-- Games and moves use Postgres Changes[\s\S]*$/m, "");
  await db.exec(pgliteCompatibleSql);

  const hardeningUrl = new URL("../supabase/migrations/20261216004227_restrict_trigger_function_execute.sql", import.meta.url);
  const hardeningMigration = await (await import("node:fs/promises")).readFile(hardeningUrl, "utf8");
  await db.exec(hardeningMigration);

  const provisioningUrl = new URL("../supabase/migrations/20261216120000_auth_provisioning.sql", import.meta.url);
  const provisioningMigration = await (await import("node:fs/promises")).readFile(provisioningUrl, "utf8");
  await db.exec(provisioningMigration);

  await insertGuest(WHITE, "White Player");
  await insertGuest(BLACK, "Black Player");
  await insertGuest(BYSTANDER, "Visitor");
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe("Supabase online migration", () => {
  it("restricts API-role execution on trigger-only SECURITY DEFINER functions", async () => {
    const grants = await db.query<{
      created_anon: boolean;
      created_authenticated: boolean;
      updated_anon: boolean;
      updated_authenticated: boolean;
      result_anon: boolean;
      result_authenticated: boolean;
    }>(`
      SELECT
        has_function_privilege('anon', 'public.vanta_auth_user_created()', 'EXECUTE') AS created_anon,
        has_function_privilege('authenticated', 'public.vanta_auth_user_created()', 'EXECUTE') AS created_authenticated,
        has_function_privilege('anon', 'public.vanta_auth_user_updated()', 'EXECUTE') AS updated_anon,
        has_function_privilege('authenticated', 'public.vanta_auth_user_updated()', 'EXECUTE') AS updated_authenticated,
        has_function_privilege('anon', 'public.vanta_record_game_result()', 'EXECUTE') AS result_anon,
        has_function_privilege('authenticated', 'public.vanta_record_game_result()', 'EXECUTE') AS result_authenticated
    `);
    expect(grants.rows[0]).toEqual({
      created_anon: false,
      created_authenticated: false,
      updated_anon: false,
      updated_authenticated: false,
      result_anon: false,
      result_authenticated: false,
    });
  });

  it("enforces atomic database-backed rate limits", async () => {
    const attempts: boolean[] = [];
    for (let index = 0; index < 4; index += 1) {
      attempts.push((await db.query<{ allowed: boolean }>(
        "SELECT public.vanta_consume_rate_limit('test-bucket',2,60000) AS allowed",
      )).rows[0].allowed);
    }
    expect(attempts).toEqual([true, true, false, false]);
  });

  it("creates guest profiles, converts them to permanent identities, and reserves names globally", async () => {
    const guest = (await db.query("SELECT is_guest,username,display_name FROM public.profiles WHERE id=$1", [BYSTANDER])).rows[0];
    expect(guest).toEqual({ is_guest: true, username: null, display_name: "Visitor" });

    await db.query(
      `UPDATE auth.users
          SET email=$2,
              raw_app_meta_data=$3::jsonb,
              raw_user_meta_data=$4::jsonb
        WHERE id=$1`,
      [
        BYSTANDER,
        "visitor_01@players.vantachess.invalid",
        JSON.stringify({ vanta_identity: "registered" }),
        JSON.stringify({ username: "Visitor_01", display_name: "Visitor Player" }),
      ],
    );
    const converted = (await db.query(
      "SELECT is_guest,username,username_normalized,display_name FROM public.profiles WHERE id=$1",
      [BYSTANDER],
    )).rows[0];
    expect(converted).toEqual({
      is_guest: false,
      username: "Visitor_01",
      username_normalized: "visitor_01",
      display_name: "Visitor Player",
    });

    await expect(insertGuest("60000000-0000-4000-8000-000000000006", "White Player")).rejects.toThrow();
  });

  it("accepts GoTrue adminUserCreate ordering, which sets vanta_identity after the INSERT", async () => {
    const email = `g${GOTRUE_GUEST.replaceAll("-", "")}@guests.vantachess.invalid`;
    // GoTrue's adminUserCreate creates the auth.users row with provider app
    // metadata and only then merges app_metadata (vanta_identity) via UPDATE.
    await db.query(
      `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
      [GOTRUE_GUEST, email, JSON.stringify(GOTRUE_APP_META), JSON.stringify({ display_name: "GoTrue Guest" })],
    );
    const pending = await db.query("SELECT id FROM public.profiles WHERE id=$1", [GOTRUE_GUEST]);
    expect(pending.rows).toHaveLength(0);

    await db.query(
      "UPDATE auth.users SET raw_app_meta_data=$2::jsonb WHERE id=$1",
      [GOTRUE_GUEST, JSON.stringify({ ...GOTRUE_APP_META, vanta_identity: "guest" })],
    );
    // Confirm() adds email_verified to user metadata in the same transaction.
    await db.query(
      "UPDATE auth.users SET raw_user_meta_data=$2::jsonb WHERE id=$1",
      [GOTRUE_GUEST, JSON.stringify({ display_name: "GoTrue Guest", email_verified: true })],
    );

    const profile = (await db.query(
      "SELECT is_guest,username,username_normalized,display_name,display_name_key FROM public.profiles WHERE id=$1",
      [GOTRUE_GUEST],
    )).rows[0];
    expect(profile).toEqual({
      is_guest: true,
      username: null,
      username_normalized: null,
      display_name: "GoTrue Guest",
      display_name_key: "gotrue guest",
    });
    expect((await db.query("SELECT kind FROM public.profile_names WHERE user_id=$1", [GOTRUE_GUEST])).rows)
      .toEqual([{ kind: "display_name" }]);
    expect((await db.query("SELECT user_id FROM public.profile_preferences WHERE user_id=$1", [GOTRUE_GUEST])).rows)
      .toHaveLength(1);

    // Convert through the same UPDATE order GoTrue's adminUserUpdate uses:
    // email first, then app_metadata, then user_metadata.
    await db.query(
      "UPDATE auth.users SET email=$2 WHERE id=$1",
      [GOTRUE_GUEST, "gotrue_named@players.vantachess.invalid"],
    );
    await db.query(
      "UPDATE auth.users SET raw_app_meta_data=$2::jsonb WHERE id=$1",
      [GOTRUE_GUEST, JSON.stringify({ ...GOTRUE_APP_META, vanta_identity: "registered" })],
    );
    const intermediate = (await db.query<{ is_guest: boolean; username_normalized: string; display_name: string }>(
      "SELECT is_guest,username_normalized,display_name FROM public.profiles WHERE id=$1",
      [GOTRUE_GUEST],
    )).rows[0];
    expect(intermediate.is_guest).toBe(false);
    expect(intermediate.username_normalized).toBe("gotrue_named");

    await db.query(
      "UPDATE auth.users SET raw_user_meta_data=$2::jsonb WHERE id=$1",
      [GOTRUE_GUEST, JSON.stringify({ display_name: "GoTrue Named", username: "GoTrue_Named", email_verified: true })],
    );
    const converted = (await db.query(
      "SELECT is_guest,username,username_normalized,display_name,display_name_key FROM public.profiles WHERE id=$1",
      [GOTRUE_GUEST],
    )).rows[0];
    expect(converted).toEqual({
      is_guest: false,
      username: "GoTrue_Named",
      username_normalized: "gotrue_named",
      display_name: "GoTrue Named",
      display_name_key: "gotrue named",
    });
    expect((await db.query(
      "SELECT kind FROM public.profile_names WHERE user_id=$1 ORDER BY kind",
      [GOTRUE_GUEST],
    )).rows).toEqual([{ kind: "display_name" }, { kind: "username" }]);
    expect((await db.query(
      "SELECT normalized_name FROM public.profile_names WHERE user_id=$1 AND normalized_name='gotrue guest'",
      [GOTRUE_GUEST],
    )).rows).toHaveLength(0);
  });

  it("still rejects unknown identities and foreign emails", async () => {
    await expect(db.query(
      `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
      [
        "50000000-0000-4000-8000-000000000005",
        "someone@example.com",
        JSON.stringify(GOTRUE_APP_META),
        JSON.stringify({ display_name: "Intruder" }),
      ],
    )).rejects.toThrow();

    await expect(db.query(
      `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
      [
        "60000000-0000-4000-8000-000000000006",
        "g600000000000000000000000000000066@guests.vantachess.invalid",
        JSON.stringify({ ...GOTRUE_APP_META, vanta_identity: "admin" }),
        JSON.stringify({ display_name: "Admin" }),
      ],
    )).rejects.toThrow(/unsupported VANTA identity type/);

    await expect(db.query(
      `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
      [
        "70000000-0000-4000-8000-000000000007",
        "wrong@example.com",
        JSON.stringify({ ...GOTRUE_APP_META, vanta_identity: "guest" }),
        JSON.stringify({ display_name: "Wrong Mail" }),
      ],
    )).rejects.toThrow(/invalid guest identity/);

    await expect(db.query(
      `INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
       VALUES ($1,$2,$3::jsonb,$4::jsonb)`,
      [
        "80000000-0000-4000-8000-000000000008",
        "g800000000000000000000000000000088@guests.vantachess.invalid",
        JSON.stringify(GOTRUE_APP_META),
        JSON.stringify({ display_name: "Pending" }),
      ],
    )).resolves.toBeDefined();
    await expect(db.query(
      "UPDATE auth.users SET raw_app_meta_data=$2::jsonb WHERE id=$1",
      ["80000000-0000-4000-8000-000000000008", JSON.stringify({ ...GOTRUE_APP_META, vanta_identity: "guest" })],
    )).resolves.toBeDefined();
  });

  it("matches a requested color into the correct public seat and hides games from nonparticipants", async () => {
    const first = (await db.query<{ result: { game_id: string; created: boolean } }>(
      "SELECT public.vanta_match_public($1,180000,2000,'white') AS result",
      [WHITE],
    )).rows[0].result;
    const second = (await db.query<{ result: { game_id: string; created: boolean } }>(
      "SELECT public.vanta_match_public($1,180000,2000,'black') AS result",
      [BLACK],
    )).rows[0].result;

    expect(second.game_id).toBe(first.game_id);
    expect(second.created).toBe(false);
    const game = (await db.query(
      "SELECT white_player_id,black_player_id,status,version FROM public.games WHERE id=$1",
      [first.game_id],
    )).rows[0];
    expect(game).toEqual({ white_player_id: WHITE, black_player_id: BLACK, status: "active", version: 1 });
    await expect(db.query("SELECT public.vanta_game_snapshot($1,$2)", [first.game_id, BYSTANDER])).rejects.toThrow();
  });

  it("commits versioned, idempotent moves, records results, and enforces participant-only RLS", async () => {
    const gameId = (await db.query<{ id: string }>(
      "SELECT id FROM public.games WHERE created_by=$1 AND status='active'",
      [WHITE],
    )).rows[0].id;
    const e4Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    const e5Fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2";
    const key1 = "40000000-0000-4000-8000-000000000004";
    const key2 = "50000000-0000-4000-8000-000000000005";
    const applyE4 = () => db.query<{ result: { ok: boolean; duplicate?: boolean } }>(
      `SELECT public.vanta_apply_move(
        $1,$2,1,0,$3,$4,'e2e4','e4','e2','e4','p',NULL,NULL,'b',$5,'1. e4 *','*',NULL
      ) AS result`,
      [gameId, WHITE, START_FEN, key1, e4Fen],
    );

    expect((await applyE4()).rows[0].result.ok).toBe(true);
    expect((await applyE4()).rows[0].result.duplicate).toBe(true);
    const stale = (await db.query<{ result: { ok: boolean; reason?: string } }>(
      `SELECT public.vanta_apply_move(
        $1,$2,1,0,$3,'60000000-0000-4000-8000-000000000006',
        'd2d4','d4','d2','d4','p',NULL,NULL,'b',$4,'1. d4 *','*',NULL
      ) AS result`,
      [gameId, WHITE, START_FEN, e4Fen],
    )).rows[0].result;
    expect(stale).toEqual({ ok: false, reason: "conflict" });

    const blackMove = (await db.query<{ result: { ok: boolean } }>(
      `SELECT public.vanta_apply_move(
        $1,$2,2,1,$3,$4,'e7e5','e5','e7','e5','p',NULL,NULL,'b',$5,'1. e4 e5 *','*',NULL
      ) AS result`,
      [gameId, BLACK, e4Fen, key2, e5Fen],
    )).rows[0].result;
    expect(blackMove.ok).toBe(true);
    const snapshot = (await db.query<{ game: { ply: number; fen: string; moves: { uci: string }[] } }>(
      "SELECT public.vanta_game_snapshot($1,$2) AS game",
      [gameId, WHITE],
    )).rows[0].game;
    expect(snapshot.ply).toBe(2);
    expect(snapshot.fen).toBe(e5Fen);
    expect(snapshot.moves.map((move: { uci: string }) => move.uci)).toEqual(["e2e4", "e7e5"]);

    expect((await db.query<{ result: { ok: boolean } }>(
      "SELECT public.vanta_draw_action($1,$2,'offer') AS result",
      [gameId, WHITE],
    )).rows[0].result.ok).toBe(true);
    expect((await db.query<{ result: { ok: boolean; status: string } }>(
      "SELECT public.vanta_draw_action($1,$2,'cancel') AS result",
      [gameId, WHITE],
    )).rows[0].result.status).toBe("cancel");

    expect((await db.query<{ result: { ok: boolean } }>(
      "SELECT public.vanta_resign_game($1,$2,'resignation') AS result",
      [gameId, WHITE],
    )).rows[0].result.ok).toBe(true);
    expect((await db.query("SELECT wins,losses FROM public.profiles WHERE id=$1", [BLACK])).rows[0])
      .toEqual({ wins: 1, losses: 0 });

    await db.query("SET ROLE authenticated");
    try {
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [BYSTANDER]);
      const hidden = await db.query("SELECT id FROM public.games WHERE id=$1", [gameId]);
      expect(hidden.rows).toHaveLength(0);
      await expect(db.query("UPDATE public.games SET result='0-1' WHERE id=$1", [gameId])).rejects.toThrow();
    } finally {
      await db.query("RESET ROLE");
    }

    const timedLobby = (await db.query<{ result: { game_id: string } }>(
      "SELECT public.vanta_match_public($1,60000,0,'white') AS result",
      [WHITE],
    )).rows[0].result;
    const timedMatch = (await db.query<{ result: { game_id: string } }>(
      "SELECT public.vanta_match_public($1,60000,0,'black') AS result",
      [BLACK],
    )).rows[0].result;
    expect(timedMatch.game_id).toBe(timedLobby.game_id);
    await db.query("SELECT public.vanta_draw_action($1,$2,'offer')", [timedMatch.game_id, WHITE]);
    const accepted = (await db.query<{ result: { ok: boolean } }>(
      "SELECT public.vanta_draw_action($1,$2,'accept') AS result",
      [timedMatch.game_id, BLACK],
    )).rows[0].result;
    expect(accepted.ok).toBe(true);
    const drawResult = (await db.query<{ status: string; result: string; white_ms: number; clock_running_color: string | null }>(
      "SELECT status,result,white_ms,clock_running_color FROM public.games WHERE id=$1",
      [timedMatch.game_id],
    )).rows[0];
    expect(drawResult.status).toBe("finished");
    expect(drawResult.result).toBe("1/2-1/2");
    expect(drawResult.white_ms).toBeGreaterThan(0);
    expect(drawResult.white_ms).toBeLessThanOrEqual(60_000);
    expect(drawResult.clock_running_color).toBeNull();
  });
});
