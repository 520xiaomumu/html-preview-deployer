import { usesSupabaseBackend } from './data-backend.ts';
import { removeHostedFiles } from './hosted-client.ts';
import { sql } from './hosted-sql.ts';
import { getStoragePathFromFilePath } from './storage.ts';

const CLEANUP_SETTING_KEY = 'hosted_cleanup_day';

function beijingDate(now = new Date()) {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function beijingYesterdayStart(now = new Date()) {
  const beijingNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return new Date(Date.UTC(
    beijingNow.getUTCFullYear(),
    beijingNow.getUTCMonth(),
    beijingNow.getUTCDate() - 1,
  ) - 8 * 60 * 60 * 1000);
}

export async function runHostedCleanup(now = new Date()) {
  const cutoff = beijingYesterdayStart(now);
  const candidates = await sql<{ id: string; code: string; file_path: string | null }>(
    `SELECT d.id, d.code, v.file_path
     FROM deployments d
     LEFT JOIN deployment_versions v ON v.deployment_id = d.id
     WHERE COALESCE(d.like_count, 0) = 0
       AND (d.version_count <= 1 OR d.last_content_uploaded_at < $1)`,
    [cutoff.toISOString()],
  );
  const ids = Array.from(new Set(candidates.map((row) => row.id)));
  if (ids.length === 0) return { deletedCount: 0, cutoff: cutoff.toISOString() };

  const paths = new Set<string>();
  for (const row of candidates) {
    paths.add(`html/${row.code}.html`);
    paths.add(`qrcodes/${row.code}.png`);
    if (row.file_path) paths.add(getStoragePathFromFilePath(row.file_path, row.code));
  }
  await removeHostedFiles(Array.from(paths));
  await sql('UPDATE deployments SET current_version_id = NULL WHERE id = ANY($1::uuid[])', [ids]);
  const deleted = await sql<{ id: string }>(
    'DELETE FROM deployments WHERE id = ANY($1::uuid[]) RETURNING id',
    [ids],
  );
  return { deletedCount: deleted.length, cutoff: cutoff.toISOString() };
}

let cleanupTask: Promise<void> | null = null;

export function maybeRunHostedCleanup() {
  if (usesSupabaseBackend()) return Promise.resolve();
  cleanupTask ??= runDailyCleanup().finally(() => {
    cleanupTask = null;
  });
  return cleanupTask;
}

async function runDailyCleanup() {
  const today = beijingDate();
  const rows = await sql<{ value: { day?: string } | null }>(
    'SELECT value FROM app_settings WHERE key = $1',
    [CLEANUP_SETTING_KEY],
  );
  if (rows[0]?.value?.day === today) return;
  await runHostedCleanup();
  await sql(
    `INSERT INTO app_settings (key, value)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [CLEANUP_SETTING_KEY, JSON.stringify({ day: today })],
  );
}
