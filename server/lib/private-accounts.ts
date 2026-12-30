import { randomUUID } from "node:crypto";
import { AuthApiError, type AdminUserAttributes, type User, type UserResponse } from "@supabase/supabase-js";
import { Pool } from "pg";

let pool: Pool | undefined;

function accountsPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString?.trim()) throw new Error("Account database is not configured");
    pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000, statement_timeout: 10_000 });
    // An idle connection can fail outside any query. Keep database diagnostics out of logs and responses.
    pool.on("error", () => console.error("Idle account database connection failed"));
  }
  return pool;
}

const userColumns = `
  id, aud, role, email, phone, email_confirmed_at, phone_confirmed_at, confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at,
  is_anonymous, is_sso_user, banned_until, deleted_at
`;

interface AccountRow {
  id: string;
  aud: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  email_confirmed_at: Date | null;
  phone_confirmed_at: Date | null;
  confirmed_at: Date | null;
  raw_app_meta_data: User["app_metadata"] | null;
  raw_user_meta_data: User["user_metadata"] | null;
  created_at: Date | null;
  updated_at: Date | null;
  last_sign_in_at: Date | null;
  is_anonymous: boolean;
  is_sso_user: boolean;
  banned_until: Date | null;
  deleted_at: Date | null;
}

function asUser(row: AccountRow): User {
  return {
    id: row.id,
    aud: row.aud || "authenticated",
    role: row.role ?? undefined,
    email: row.email || undefined,
    phone: row.phone || undefined,
    email_confirmed_at: row.email_confirmed_at?.toISOString(),
    phone_confirmed_at: row.phone_confirmed_at?.toISOString(),
    confirmed_at: row.confirmed_at?.toISOString(),
    app_metadata: row.raw_app_meta_data ?? {},
    user_metadata: row.raw_user_meta_data ?? {},
    created_at: row.created_at?.toISOString() ?? new Date(0).toISOString(),
    updated_at: row.updated_at?.toISOString(),
    last_sign_in_at: row.last_sign_in_at?.toISOString(),
    is_anonymous: row.is_anonymous,
    is_sso_user: row.is_sso_user,
    banned_until: row.banned_until?.toISOString(),
    deleted_at: row.deleted_at?.toISOString(),
  };
}

function accountError(error: unknown): AuthApiError {
  if (error instanceof AuthApiError) return error;
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return new AuthApiError("Contact is already in use", 409, "contact_conflict");
  if (code === "23503") return new AuthApiError("Account has dependent records", 409, "account_in_use");
  if (code === "22P02") return new AuthApiError("Invalid account ID", 400, "bad_request");
  return new AuthApiError("Account database unavailable", 500, "unexpected_failure");
}

function userResponse(row: AccountRow | undefined): UserResponse {
  if (!row) return { data: { user: null }, error: new AuthApiError("Account not found", 404, "user_not_found") };
  return { data: { user: asUser(row) }, error: null };
}

function confirmedContact(attributes: AdminUserAttributes) {
  const email = attributes.email?.trim().toLowerCase();
  const phone = attributes.phone?.trim().replace(/^\+/, "");
  if (email && !phone && attributes.email_confirm === true && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { provider: "google", email, phone: null } as const;
  }
  if (phone && !email && attributes.phone_confirm === true && /^[1-9][0-9]{7,14}$/.test(phone)) {
    return { provider: "phone", email: null, phone } as const;
  }
  throw new AuthApiError("A verified email or phone is required", 400, "validation_failed");
}

/** Server-side access to existing account records for Google Identity and account administration. */
export const privateAccounts = {
  async getUserById(id: string): Promise<UserResponse> {
    try {
      const result = await accountsPool().query<AccountRow>(
        `select ${userColumns} from auth.users where id = $1 and deleted_at is null`,
        [id],
      );
      return userResponse(result.rows[0]);
    } catch (error) {
      return { data: { user: null }, error: accountError(error) };
    }
  },

  async listUsers({ page = 1, perPage = 50 } = {}) {
    try {
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(perPage) || perPage < 1 ||
        !Number.isSafeInteger((page - 1) * perPage)) {
        throw new AuthApiError("Invalid account pagination", 400, "bad_request");
      }
      const result = await accountsPool().query<AccountRow & { total: string }>(
        `select users.*, totals.total
         from (select count(id) as total from auth.users where deleted_at is null) as totals
         left join lateral (
           select ${userColumns} from auth.users
           where deleted_at is null
           order by created_at, id
           limit $1 offset $2
         ) as users on true
         order by users.created_at, users.id`,
        [perPage, (page - 1) * perPage],
      );
      const total = Number(result.rows[0]?.total ?? 0);
      const lastPage = Math.ceil(total / perPage);
      return {
        data: {
          users: result.rows.filter((row) => row.id !== null).map(asUser),
          aud: "authenticated",
          total,
          lastPage,
          nextPage: page < lastPage ? page + 1 : null,
        },
        error: null,
      };
    } catch (error) {
      return { data: { users: [] as [] }, error: accountError(error) };
    }
  },

  async deleteUser(id: string): Promise<UserResponse> {
    try {
      const result = await accountsPool().query<AccountRow>(
        `delete from auth.users where id = $1 returning ${userColumns}`,
        [id],
      );
      return userResponse(result.rows[0]);
    } catch (error) {
      return { data: { user: null }, error: accountError(error) };
    }
  },

  async createUser(attributes: AdminUserAttributes): Promise<UserResponse> {
    try {
      const { email, phone, provider } = confirmedContact(attributes);
      const result = await accountsPool().query<AccountRow>(
        `insert into auth.users (
           id, instance_id, aud, role, email, phone, email_confirmed_at, phone_confirmed_at,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at
         ) values (
           $1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           $2::text, $3::text, case when $2::text is not null then now() end, case when $3::text is not null then now() end,
           $4, $5, now(), now()
         ) returning ${userColumns}`,
        [randomUUID(), email, phone, { provider, providers: [provider] }, attributes.user_metadata ?? {}],
      );
      return userResponse(result.rows[0]);
    } catch (error) {
      return { data: { user: null }, error: accountError(error) };
    }
  },

  async updateUserById(id: string, attributes: AdminUserAttributes): Promise<UserResponse> {
    try {
      const { email, phone } = confirmedContact(attributes);
      // Assign only the supplied contact so the email trigger runs only for email updates.
      const contactColumn = email ? "email" : "phone";
      const confirmationColumn = email ? "email_confirmed_at" : "phone_confirmed_at";
      const result = await accountsPool().query<AccountRow>(
        `update auth.users set
           ${contactColumn} = $2::text,
           ${confirmationColumn} = case
             when ${contactColumn} = $2::text then coalesce(${confirmationColumn}, now()) else now()
           end,
           updated_at = now()
         where id = $1 and deleted_at is null
         returning ${userColumns}`,
        [id, email ?? phone],
      );
      return userResponse(result.rows[0]);
    } catch (error) {
      return { data: { user: null }, error: accountError(error) };
    }
  },
};
