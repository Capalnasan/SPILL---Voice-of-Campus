import { createPool, type Pool as MysqlPool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2";
import { MysqlDialect } from "kysely";
import { Pool } from "pg";

type Result<T> = { rows: T[]; rowCount: number };
type Query = <T extends object = Record<string, unknown>>(sql: string, parameters?: readonly unknown[]) => Promise<Result<T>>;
type Connection = { query: Query; release: () => void };
type Database = {
  engine: "postgres" | "mariadb";
  authDatabase: Pool | { dialect: MysqlDialect; type: "mysql"; transaction: true };
  query: Query;
  connect: () => Promise<Connection>;
};

const globalForDb = globalThis as typeof globalThis & {
  __spillDatabase?: { url: string; database: Database; close: () => Promise<void> };
};

// MariaDB returns numeric predicates and JSON expressions as SQL scalar values.
const booleanColumns = new Set([
  "anonymous", "owned", "liked", "saved", "has_image", "following", "deleted", "blocked", "unread",
  "anonymous_by_default", "reaction_notifications", "reply_notifications", "sensitive",
  "anonymous_post", "post_anonymous", "reveal_approved",
  "post_deleted", "reply_deleted", "account_deleted", "restorable",
]);
const jsonColumns = new Set(["poll_options", "votes", "updates", "audit", "history"]);
const ignoreDuplicateClause = /ON CONFLICT(?: \([^)]*\))? DO NOTHING\s*$/i;

function postgresQuery(client: Pick<Pool, "query">): Query {
  return async (sql, parameters = []) => {
    const result = await client.query(sql, [...parameters]);
    return { rows: result.rows, rowCount: result.rowCount ?? 0 };
  };
}

function mariaQuery(client: Pick<ReturnType<MysqlPool["promise"]> | ReturnType<PoolConnection["promise"]>, "execute">): Query {
  return async <T extends object>(sql: string, parameters: readonly unknown[] = []) => {
    const values: (string | number | boolean | Date | Buffer | null)[] = [];
    const ignoreDuplicate = ignoreDuplicateClause.test(sql);
    // Translate only the forms used in Spill's shared SQL. Values are bound separately.
    const statement = sql
      .replace(ignoreDuplicateClause, "")
      .replace(/ON CONFLICT \([^)]*\) DO UPDATE SET/gi, "ON DUPLICATE KEY UPDATE")
      .replace(/\bEXCLUDED\.(\w+)/gi, "VALUES($1)")
      .replace(/\bFOR UPDATE OF \w+/gi, "FOR UPDATE")
      .replace(/\bstrpos\(/gi, "instr(")
      .replace(/\bcardinality\(/gi, "json_length(")
      .replace(/\bnow\(\)/gi, "CURRENT_TIMESTAMP(6)")
      .replace(/(=\s*ANY|<>\s*ALL)\((\$\d+)::(?:text|uuid)\[\]\)/gi,
        (_, operator: string, value: string) => `${operator.startsWith("=") ? "IN" : "NOT IN"}
          (SELECT item FROM JSON_TABLE(${value}, '$[*]' COLUMNS (item VARCHAR(255) PATH '$')) AS list_items)`)
      .replace(/unnest\((\$\d+)::(?:text|uuid)\[\]\) AS id/gi,
        (_, value: string) => `JSON_TABLE(${value}, '$[*]' COLUMNS (id VARCHAR(255) PATH '$')) AS list_items`)
      .replace(/(::(?:uuid|text|boolean|smallint|int|json|timestamptz)\b)|\$(\d+)/g, (_, cast: string | undefined, index: string | undefined) => {
        if (cast) return "";
        const value = parameters[Number(index) - 1];
        if (Array.isArray(value)) values.push(JSON.stringify(value));
        else if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"
          || value instanceof Date || Buffer.isBuffer(value)) values.push(value);
        else throw new TypeError("Unsupported database parameter.");
        return "?";
      });
    let result: RowDataPacket[] | ResultSetHeader;
    try {
      [result] = await client.execute<RowDataPacket[] | ResultSetHeader>(statement, values);
    } catch (error) {
      if (ignoreDuplicate && (error as { code?: string }).code === "ER_DUP_ENTRY") return { rows: [], rowCount: 0 };
      throw error;
    }
    if (!Array.isArray(result)) return { rows: [], rowCount: result.affectedRows };
    for (const row of result) {
      for (const column of Object.keys(row)) {
        const value = row[column];
        if (booleanColumns.has(column) && value !== null) row[column] = Boolean(value);
        if (jsonColumns.has(column) && typeof value === "string") row[column] = JSON.parse(value);
      }
    }
    return { rows: result as T[], rowCount: result.length };
  };
}

export function getDatabase(): Database {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required in live mode.");
  if (globalForDb.__spillDatabase?.url === url) return globalForDb.__spillDatabase.database;
  const previous = globalForDb.__spillDatabase;
  const limit = process.env.VERCEL_ENV ? 4 : 10;
  const protocol = new URL(url).protocol;
  if (protocol === "mysql:") {
    const authPool = createPool({
      uri: url, connectionLimit: 4, maxIdle: 2, connectTimeout: 5_000, idleTimeout: 10_000,
      queueLimit: 50, charset: "utf8mb4_bin", timezone: "Z", decimalNumbers: true,
    });
    authPool.on("connection", (connection) => {
      connection.query("SET time_zone = '+00:00', sql_mode = CONCAT(@@sql_mode, ',ANSI_QUOTES,PIPES_AS_CONCAT')",
        (error) => { if (error) connection.destroy(); });
    });
    const pool = authPool.promise();
    globalForDb.__spillDatabase = {
      url, close: () => pool.end(),
      database: {
        engine: "mariadb",
        authDatabase: { dialect: new MysqlDialect({ pool: authPool }), type: "mysql", transaction: true },
        query: mariaQuery(pool),
        async connect() {
          const connection = await pool.getConnection();
          return { query: mariaQuery(connection), release: () => connection.release() };
        },
      },
    };
  } else {
    if (protocol !== "postgres:" && protocol !== "postgresql:") throw new Error("Unsupported DATABASE_URL scheme.");
    const authPool = new Pool({ connectionString: url, max: limit, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 10_000 });
    authPool.on("error", (error) => console.error("Spill database pool error.", error.message));
    globalForDb.__spillDatabase = {
      url, close: () => authPool.end(),
      database: {
        engine: "postgres", authDatabase: authPool, query: postgresQuery(authPool),
        async connect() {
          const connection = await authPool.connect();
          return { query: postgresQuery(connection), release: () => connection.release() };
        },
      },
    };
  }
  if (previous) void previous.close().catch(() => {});
  return globalForDb.__spillDatabase.database;
}

export type DatabaseConnection = Connection;

export async function inTransaction<T>(work: (client: Connection) => Promise<T>): Promise<T> {
  const client = await getDatabase().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
