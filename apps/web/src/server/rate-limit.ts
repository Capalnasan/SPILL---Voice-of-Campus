import { getDatabase } from "./db";

/** Atomically increments and checks the per-user hourly write limit for an action. */
export async function enforceHourlyLimit(userId: string, action: string, limit: number): Promise<boolean> {
  const { rows } = await getDatabase().query<{ attempts: number }>(
    `INSERT INTO spill_write_limit (user_id, action, window_start, attempts)
     VALUES ($1, $2, now(), 1)
     ON CONFLICT (user_id, action) DO UPDATE SET
       attempts = CASE
         WHEN spill_write_limit.window_start <= now() - interval '1 hour' THEN 1
         ELSE least(spill_write_limit.attempts + 1, $3::int + 1)
       END,
       window_start = CASE
         WHEN spill_write_limit.window_start <= now() - interval '1 hour' THEN now()
         ELSE spill_write_limit.window_start
       END
     RETURNING attempts`,
    [userId, action, limit],
  );
  return (rows[0]?.attempts ?? 1) <= limit;
}
