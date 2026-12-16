/**
 * In-process Supabase client fake backed by a real PGlite Postgres database.
 * It implements the small PostgREST/auth/token surface the vanta-online Edge
 * Function uses (from/select/in/eq/order/limit/maybeSingle/single/insert/update/
 * delete/or/upsert, rpc, storage-free auth admin createUser/updateUserById/
 * getUserById/deleteUser and signInWithPassword + getUser) so the actual Edge
 * Function code can be exercised against the real migration SQL and triggers.
 */
import type { PGlite } from "@electric-sql/pglite";

type Row = Record<string, unknown>;

interface Filter {
  kind: "eq" | "in" | "is" | "neq" | "or";
  column?: string;
  value?: unknown;
  values?: unknown[];
  or?: string;
}

export interface FakeUser {
  id: string;
  email: string;
  password: string;
  app_metadata: Row;
  user_metadata: Row;
}

export interface FakeAuthState {
  users: Map<string, FakeUser>;
  tokens: Map<string, string>;
}

class QueryBuilder {
  private table: string;
  private db: PGlite;
  private action: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private columns = "*";
  private filters: Filter[] = [];
  private payload: Row | Row[] | null = null;
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private singleMode: "one" | "maybe" | null = null;
  private returning = false;
  private onConflict: string | null = null;
  private headCount = false;

  constructor(db: PGlite, table: string) {
    this.db = db;
    this.table = table;
  }

  select(columns = "*") {
    this.columns = columns;
    if (this.action !== "select") this.returning = true;
    return this;
  }
  insert(payload: Row | Row[]) {
    this.action = "insert";
    this.payload = payload;
    return this;
  }
  upsert(payload: Row | Row[], options?: { onConflict?: string }) {
    this.action = "upsert";
    this.payload = payload;
    if (options?.onConflict) this.onConflict = options.onConflict;
    return this;
  }
  update(payload: Row) {
    this.action = "update";
    this.payload = payload;
    return this;
  }
  delete() {
    this.action = "delete";
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push({ kind: "neq", column, value });
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push({ kind: "in", column, values });
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push({ kind: "is", column, value });
    return this;
  }
  or(expression: string) {
    this.filters.push({ kind: "or", or: expression });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  maybeSingle() {
    this.singleMode = "maybe";
    return this;
  }
  single() {
    this.singleMode = "one";
    return this;
  }
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string; code?: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  private whereSql(startIndex: number): { sql: string; params: unknown[] } {
    const parts: string[] = [];
    const params: unknown[] = [];
    let index = startIndex;
    for (const filter of this.filters) {
      if (filter.kind === "eq") {
        if (filter.value === null) {
          parts.push(`"${filter.column}" is null`);
        } else {
          params.push(filter.value);
          parts.push(`"${filter.column}" = $${index++}`);
        }
      } else if (filter.kind === "neq") {
        if (filter.value === null) {
          parts.push(`"${filter.column}" is not null`);
        } else {
          params.push(filter.value);
          parts.push(`"${filter.column}" <> $${index++}`);
        }
      } else if (filter.kind === "in") {
        const values = filter.values ?? [];
        if (values.length === 0) {
          parts.push("false");
        } else {
          const placeholders = values.map(() => `$${index++}`);
          params.push(...values);
          parts.push(`"${filter.column}" in (${placeholders.join(",")})`);
        }
      } else if (filter.kind === "is") {
        parts.push(filter.value === null ? `"${filter.column}" is null` : `"${filter.column}" is ${String(filter.value)}`);
      } else if (filter.kind === "or") {
        const columns = new Set<string>();
        for (const clause of (filter.or ?? "").split(",")) {
          const [column, op] = clause.split(".");
          if (column && op) columns.add(column);
        }
        if (columns.size === 0) throw new Error(`Unsupported or() filter: ${filter.or}`);
        const clauses = (filter.or ?? "").split(",").map((clause) => {
          const match = /^([^.]+)\.(eq|is)\.(.*)$/.exec(clause);
          if (!match) throw new Error(`Unsupported or() clause: ${clause}`);
          const [, column, op, value] = match;
          if (op === "is" && value === "null") return `"${column}" is null`;
          params.push(value);
          return `"${column}" = $${index++}`;
        });
        parts.push(`(${clauses.join(" or ")})`);
      }
    }
    return { sql: parts.length ? ` where ${parts.join(" and ")}` : "", params };
  }

  async execute(): Promise<{ data: unknown; error: { message: string; code?: string } | null }> {
    try {
      if (this.action === "select") {
        const columns = this.columns === "*"
          ? "*"
          : this.columns.split(",").map((column) => `"${column.trim()}"`).join(", ");
        const { sql, params } = this.whereSql(1);
        const order = this.orderBy ? ` order by "${this.orderBy.column}" ${this.orderBy.ascending ? "asc" : "desc"}` : "";
        const limit = this.limitCount !== null ? ` limit ${this.limitCount}` : "";
        const result = await this.db.query<Row>(`select ${columns} from public."${this.table}"${sql}${order}${limit}`, params);
        return this.finish(result.rows);
      }
      if (this.action === "insert" || this.action === "upsert") {
        const rows = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
        const outputs: Row[] = [];
        for (const row of rows) {
          const keys = Object.keys(row);
          const params = keys.map((key) => row[key]);
          const placeholders = keys.map((_, index) => `$${index + 1}`);
          const conflict = this.action === "upsert" && this.onConflict
            ? ` on conflict (${this.onConflict.split(",").map((c) => `"${c.trim()}"`).join(",")}) do nothing`
            : "";
          const sql = `insert into public."${this.table}" (${keys.map((key) => `"${key}"`).join(", ")}) values (${placeholders.join(", ")})${conflict} returning *`;
          const result = await this.db.query<Row>(sql, params);
          outputs.push(...result.rows);
        }
        if (!this.returning) return { data: null, error: null };
        return this.finish(outputs);
      }
      if (this.action === "update") {
        const row = this.payload as Row;
        const keys = Object.keys(row);
        const params = keys.map((key) => row[key]);
        const sets = keys.map((key, index) => `"${key}" = $${index + 1}`);
        const { sql, params: whereParams } = this.whereSql(keys.length + 1);
        const result = await this.db.query<Row>(
          `update public."${this.table}" set ${sets.join(", ")}${sql} returning *`,
          [...params, ...whereParams],
        );
        return this.finish(result.rows);
      }
      if (this.action === "delete") {
        const { sql, params } = this.whereSql(1);
        const result = await this.db.query<Row>(`delete from public."${this.table}"${sql} returning *`, params);
        return this.finish(result.rows);
      }
      return { data: null, error: { message: "unsupported action" } };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { data: null, error: { message } };
    }
  }

  private finish(rows: Row[]): { data: unknown; error: null } {
    if (this.singleMode === "one") {
      if (rows.length !== 1) throw new Error(`Expected exactly one row, got ${rows.length}`);
      return { data: rows[0], error: null };
    }
    if (this.singleMode === "maybe") {
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }
}

export class PgSupabaseFake {
  db: PGlite;
  auth: FakeAuthState = { users: new Map(), tokens: new Map() };
  private tokenCounter = 0;

  constructor(db: PGlite) {
    this.db = db;
  }

  /** Creates a Supabase-like client bound to this database and auth state. */
  client(options: { admin?: boolean } = {}) {
    const fake = this;
    const from = (table: string) => new QueryBuilder(fake.db, table);
    const rpc = async (name: string, params: Record<string, unknown> = {}) => {
      const keys = Object.keys(params);
      const args = keys.map((key, index) => `${key} => $${index + 1}`).join(", ");
      try {
        const result = await fake.db.query<Row>(`select public.${name}(${args}) as result`, keys.map((key) => params[key]));
        return { data: result.rows[0]?.result ?? null, error: null };
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : String(error), code: "P0001" } };
      }
    };
    return {
      from,
      rpc,
      auth: {
        getUser: async (token: string) => {
          const userId = fake.auth.tokens.get(token);
          if (!userId) return { data: { user: null }, error: { message: "invalid token" } };
          const user = fake.auth.users.get(userId);
          if (!user) return { data: { user: null }, error: { message: "user missing" } };
          return {
            data: { user: { id: user.id, email: user.email, app_metadata: user.app_metadata, user_metadata: user.user_metadata } },
            error: null,
          };
        },
        signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
          const user = [...fake.auth.users.values()].find((item) => item.email === email);
          if (!user || user.password !== password) return { data: { session: null }, error: { message: "invalid credentials" } };
          return { data: { session: fake.issueSession(user) }, error: null };
        },
        admin: {
          createUser: async (input: { email: string; password: string; app_metadata?: Row; user_metadata?: Row }) => {
            if (fake.auth.users.size > 0 && [...fake.auth.users.values()].some((user) => user.email === input.email)) {
              return { data: { user: null }, error: { message: "email already exists" } };
            }
            const id = crypto.randomUUID();
            const user: FakeUser = {
              id,
              email: input.email,
              password: input.password,
              app_metadata: { ...(options.admin ? {} : {}), ...(input.app_metadata ?? {}) },
              user_metadata: { ...(input.user_metadata ?? {}) },
            };
            fake.auth.users.set(id, user);
            try {
              // Mirror GoTrue: INSERT auth.users with provider metadata, then
              // UPDATE app_metadata (which carries vanta_identity).
              await fake.insertAuthUser(user, { provider: "email", providers: ["email"] });
              await fake.updateAuthUser(user, { app_metadata: { provider: "email", providers: ["email"], ...user.app_metadata } });
            } catch (error) {
              fake.auth.users.delete(id);
              return { data: { user: null }, error: { message: error instanceof Error ? error.message : String(error) } };
            }
            return { data: { user: { id, email: user.email, app_metadata: user.app_metadata, user_metadata: user.user_metadata } }, error: null };
          },
          updateUserById: async (id: string, input: { email?: string; password?: string; app_metadata?: Row; user_metadata?: Row }) => {
            const user = fake.auth.users.get(id);
            if (!user) return { data: { user: null }, error: { message: "user not found" } };
            const next: FakeUser = {
              ...user,
              email: input.email ?? user.email,
              password: input.password ?? user.password,
              app_metadata: input.app_metadata ? { ...user.app_metadata, ...input.app_metadata } : user.app_metadata,
              user_metadata: input.user_metadata ? { ...user.user_metadata, ...input.user_metadata } : user.user_metadata,
            };
            try {
              await fake.updateAuthUser(next, input);
            } catch (error) {
              return { data: { user: null }, error: { message: error instanceof Error ? error.message : String(error) } };
            }
            fake.auth.users.set(id, next);
            return { data: { user: { id, email: next.email, app_metadata: next.app_metadata, user_metadata: next.user_metadata } }, error: null };
          },
          getUserById: async (id: string) => {
            const user = fake.auth.users.get(id);
            if (!user) return { data: { user: null }, error: { message: "user not found" } };
            return { data: { user: { id, email: user.email, app_metadata: user.app_metadata, user_metadata: user.user_metadata } }, error: null };
          },
          deleteUser: async (id: string) => {
            fake.auth.users.delete(id);
            for (const [token, userId] of fake.auth.tokens) if (userId === id) fake.auth.tokens.delete(token);
            await fake.db.query("delete from auth.users where id = $1", [id]);
            return { data: null, error: null };
          },
        },
      },
    };
  }

  issueSession(user: FakeUser) {
    const token = `token-${++this.tokenCounter}-${crypto.randomUUID()}`;
    this.auth.tokens.set(token, user.id);
    return { access_token: token, refresh_token: `refresh-${token}`, expires_in: 3600 };
  }

  private async insertAuthUser(user: FakeUser, appMeta: Row) {
    // GoTrue creates the row with provider app metadata (vanta_identity absent).
    await this.db.query(
      `insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1,$2,$3::jsonb,$4::jsonb)`,
      [user.id, user.email, JSON.stringify(appMeta), JSON.stringify(user.user_metadata)],
    );
  }

  private async updateAuthUser(user: FakeUser, input: { email?: string; app_metadata?: Row; user_metadata?: Row }) {
    // GoTrue order: email first, then app_metadata, then user_metadata.
    if (input.email !== undefined) {
      await this.db.query("update auth.users set email = $2 where id = $1", [user.id, input.email]);
    }
    if (input.app_metadata !== undefined) {
      await this.db.query("update auth.users set raw_app_meta_data = $2::jsonb where id = $1", [user.id, JSON.stringify(input.app_metadata)]);
    }
    if (input.user_metadata !== undefined) {
      await this.db.query("update auth.users set raw_user_meta_data = $2::jsonb where id = $1", [user.id, JSON.stringify(input.user_metadata)]);
    }
  }
}
