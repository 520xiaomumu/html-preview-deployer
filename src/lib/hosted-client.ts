import { sql } from './hosted-sql.ts';

const TABLES: Record<string, string[]> = {
  deployments: [
    'id', 'code', 'title', 'description', 'filename', 'file_path', 'file_size', 'qr_code_path',
    'current_version_id', 'primary_version_strategy', 'created_at', 'updated_at', 'view_count',
    'like_count', 'version_count', 'last_content_uploaded_at', 'expires_at', 'status',
  ],
  deployment_versions: [
    'id', 'deployment_id', 'version_number', 'title', 'description', 'filename', 'file_path',
    'file_size', 'created_at', 'updated_at', 'like_count', 'status',
  ],
  deploy_api_state: ['id', 'last_success_at'],
  app_settings: ['key', 'value', 'updated_at'],
};

const JSON_COLUMNS = new Set(['app_settings.value']);

type Filter =
  | { kind: 'eq'; column: string; value: unknown }
  | { kind: 'or'; clauses: Array<{ column: string; pattern: string }> };

type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number | null };

function dbError(error: unknown): Result {
  const message = error instanceof Error ? error.message : 'Database error';
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: unknown }).code) : undefined;
  return { data: null, error: { message, code } };
}

function assertTable(table: string) {
  if (!TABLES[table]) throw new Error(`Unsupported table: ${table}`);
}

function assertColumn(table: string, column: string) {
  if (!TABLES[table]?.includes(column)) throw new Error(`Unsupported column: ${table}.${column}`);
}

function normalizeValue(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function normalizeRow(row: Record<string, unknown>) {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    next[key] = normalizeValue(value);
  }
  return next;
}

function quoteIdentifier(name: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error(`Invalid identifier: ${name}`);
  return `"${name}"`;
}

class HostedQuery {
  private filters: Filter[] = [];
  private action: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private columns = '*';
  private countExact = false;
  private payload: Record<string, unknown> | null = null;
  private conflict: string | null = null;
  private orderBy: { column: string; ascending: boolean } | null = null;
  private rowLimit: number | null = null;
  private rangeBounds: { from: number; to: number } | null = null;
  private cardinality: 'many' | 'one' | 'maybe' = 'many';
  private returning = false;
  private readonly table: string;

  constructor(table: string) {
    this.table = table;
    assertTable(table);
  }

  select(columns = '*', options?: { count?: string }) {
    this.columns = columns || '*';
    this.countExact = options?.count === 'exact';
    if (this.action !== 'select') this.returning = true;
    return this;
  }

  eq(column: string, value: unknown) {
    assertColumn(this.table, column);
    this.filters.push({ kind: 'eq', column, value });
    return this;
  }

  or(expression: string) {
    const clauses = expression.split(/(?<!\\),/).map((part) => {
      const match = part.match(/^([a-z_][a-z0-9_]*)\.ilike\.(.*)$/i);
      if (!match) throw new Error('Unsupported filter');
      assertColumn(this.table, match[1]);
      return { column: match[1], pattern: match[2].replace(/\\,/g, ',') };
    });
    this.filters.push({ kind: 'or', clauses });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    assertColumn(this.table, column);
    this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }

  limit(count: number) {
    this.rowLimit = count;
    return this;
  }

  range(from: number, to: number) {
    this.rangeBounds = { from, to };
    return this;
  }

  insert(payload: Record<string, unknown>) {
    this.action = 'insert';
    this.payload = payload;
    return this;
  }

  update(payload: Record<string, unknown>) {
    this.action = 'update';
    this.payload = payload;
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  upsert(payload: Record<string, unknown>, options?: { onConflict?: string }) {
    this.action = 'upsert';
    this.payload = payload;
    this.conflict = options?.onConflict || null;
    return this;
  }

  maybeSingle() {
    this.cardinality = 'maybe';
    return this;
  }

  single() {
    this.cardinality = 'one';
    return this;
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  private selectedColumns() {
    if (this.columns.trim() === '*') return '*';
    const names = this.columns.split(',').map((column) => column.trim()).filter(Boolean);
    names.forEach((column) => assertColumn(this.table, column));
    return names.map(quoteIdentifier).join(', ');
  }

  private where(params: unknown[]) {
    if (this.filters.length === 0) return '';
    const parts = this.filters.map((filter) => {
      if (filter.kind === 'eq') {
        params.push(filter.value);
        return `${quoteIdentifier(filter.column)} = $${params.length}`;
      }
      const orParts = filter.clauses.map((clause) => {
        params.push(clause.pattern);
        return `${quoteIdentifier(clause.column)} ILIKE $${params.length} ESCAPE '\\'`;
      });
      return `(${orParts.join(' OR ')})`;
    });
    return ` WHERE ${parts.join(' AND ')}`;
  }

  private payloadAssignments(params: unknown[]) {
    const payload = this.payload || {};
    const columns = Object.keys(payload);
    columns.forEach((column) => assertColumn(this.table, column));
    const values = columns.map((column) => {
      const value = payload[column];
      if (JSON_COLUMNS.has(`${this.table}.${column}`)) {
        params.push(JSON.stringify(value ?? null));
        return `$${params.length}::jsonb`;
      }
      params.push(value);
      return `$${params.length}`;
    });
    return { columns, values };
  }

  private async execute(): Promise<Result> {
    try {
      if (this.action === 'select') return await this.executeSelect();
      if (this.action === 'insert') return await this.executeInsert();
      if (this.action === 'update') return await this.executeUpdate();
      if (this.action === 'delete') return await this.executeDelete();
      return await this.executeUpsert();
    } catch (error) {
      return dbError(error);
    }
  }

  private async executeSelect(): Promise<Result> {
    const params: unknown[] = [];
    const where = this.where(params);
    let text = `SELECT ${this.selectedColumns()} FROM ${quoteIdentifier(this.table)}${where}`;
    if (this.orderBy) {
      text += ` ORDER BY ${quoteIdentifier(this.orderBy.column)} ${this.orderBy.ascending ? 'ASC' : 'DESC'}`;
    }
    if (this.rangeBounds) {
      params.push(this.rangeBounds.to - this.rangeBounds.from + 1);
      text += ` LIMIT $${params.length}`;
      params.push(this.rangeBounds.from);
      text += ` OFFSET $${params.length}`;
    } else if (this.rowLimit != null) {
      params.push(this.rowLimit);
      text += ` LIMIT $${params.length}`;
    }
    const rows = (await sql<Record<string, unknown>>(text, params)).map(normalizeRow);
    let count: number | null = null;
    if (this.countExact) {
      const countParams: unknown[] = [];
      const countWhere = this.where(countParams);
      const counted = await sql<{ count: string }>(
        `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(this.table)}${countWhere}`,
        countParams,
      );
      count = Number(counted[0]?.count ?? 0);
    }
    return { ...shapeRows(rows, this.cardinality), count };
  }

  private async executeInsert(): Promise<Result> {
    const params: unknown[] = [];
    const { columns, values } = this.payloadAssignments(params);
    const returning = this.returning ? ` RETURNING ${this.selectedColumns()}` : '';
    const rows = (await sql<Record<string, unknown>>(
      `INSERT INTO ${quoteIdentifier(this.table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES (${values.join(', ')})${returning}`,
      params,
    )).map(normalizeRow);
    await syncAfterVersionWrite(this.table, this.payload);
    return shapeRows(rows, this.returning ? this.cardinality : 'many');
  }

  private async executeUpdate(): Promise<Result> {
    const params: unknown[] = [];
    const { columns, values } = this.payloadAssignments(params);
    const assignments = columns.map((column, index) => `${quoteIdentifier(column)} = ${values[index]}`).join(', ');
    const where = this.where(params);
    const returning = this.returning ? ` RETURNING ${this.selectedColumns()}` : '';
    const rows = (await sql<Record<string, unknown>>(
      `UPDATE ${quoteIdentifier(this.table)} SET ${assignments}${where}${returning}`,
      params,
    )).map(normalizeRow);
    if (this.table === 'deployment_versions' && this.payload && 'file_path' in this.payload) {
      const deploymentId = rows[0]?.deployment_id || await deploymentIdForVersionFilter(this.filters);
      if (typeof deploymentId === 'string') await touchDeploymentContent(deploymentId);
    }
    return shapeRows(rows, this.returning ? this.cardinality : 'many');
  }

  private async executeDelete(): Promise<Result> {
    if (this.table === 'deployments') {
      await nullDeploymentVersionPointers(this.filters);
    }
    const params: unknown[] = [];
    const where = this.where(params);
    const returning = this.returning
      ? ` RETURNING ${this.selectedColumns()}`
      : this.table === 'deployment_versions'
        ? ' RETURNING deployment_id'
        : '';
    const rows = (await sql<Record<string, unknown>>(
      `DELETE FROM ${quoteIdentifier(this.table)}${where}${returning}`,
      params,
    )).map(normalizeRow);
    if (this.table === 'deployment_versions') {
      for (const row of rows) {
        if (typeof row.deployment_id === 'string') await refreshDeploymentVersionStats(row.deployment_id);
      }
    }
    return shapeRows(this.returning ? rows : [], this.returning ? this.cardinality : 'many');
  }

  private async executeUpsert(): Promise<Result> {
    const params: unknown[] = [];
    const { columns, values } = this.payloadAssignments(params);
    const conflict = this.conflict || (this.table === 'app_settings' ? 'key' : 'id');
    assertColumn(this.table, conflict);
    const updates = columns
      .filter((column) => column !== conflict)
      .map((column) => `${quoteIdentifier(column)} = EXCLUDED.${quoteIdentifier(column)}`)
      .join(', ');
    const text = updates
      ? `INSERT INTO ${quoteIdentifier(this.table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES (${values.join(', ')}) ON CONFLICT (${quoteIdentifier(conflict)}) DO UPDATE SET ${updates}`
      : `INSERT INTO ${quoteIdentifier(this.table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES (${values.join(', ')}) ON CONFLICT (${quoteIdentifier(conflict)}) DO NOTHING`;
    await sql(text, params);
    return { data: null, error: null };
  }
}

function shapeRows(rows: Record<string, unknown>[], cardinality: 'many' | 'one' | 'maybe'): Result {
  if (cardinality === 'many') return { data: rows, error: null };
  if (rows.length === 1) return { data: rows[0], error: null };
  if (rows.length === 0) {
    return cardinality === 'maybe'
      ? { data: null, error: null }
      : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
  }
  return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
}

async function deploymentIdForVersionFilter(filters: Filter[]) {
  const params: unknown[] = [];
  const parts = filters.flatMap((filter) => {
    if (filter.kind !== 'eq') return [];
    params.push(filter.value);
    return [`${quoteIdentifier(filter.column)} = $${params.length}`];
  });
  if (parts.length === 0) return null;
  const rows = await sql<{ deployment_id: string }>(
    `SELECT deployment_id FROM deployment_versions WHERE ${parts.join(' AND ')} LIMIT 1`,
    params,
  );
  return rows[0]?.deployment_id ?? null;
}

async function refreshDeploymentVersionStats(deploymentId: string) {
  await sql(
    `UPDATE deployments d
     SET version_count = COALESCE(stats.version_count, 0),
         last_content_uploaded_at = COALESCE(stats.last_content_uploaded_at, d.created_at)
     FROM (
       SELECT COUNT(*)::int AS version_count,
              MAX(COALESCE(updated_at, created_at)) AS last_content_uploaded_at
       FROM deployment_versions
       WHERE deployment_id = $1
     ) stats
     WHERE d.id = $1`,
    [deploymentId],
  );
}

async function touchDeploymentContent(deploymentId: string) {
  await sql(
    `UPDATE deployments
     SET last_content_uploaded_at = now(), updated_at = now()
     WHERE id = $1`,
    [deploymentId],
  );
}

async function syncAfterVersionWrite(table: string, payload: Record<string, unknown> | null) {
  if (table !== 'deployment_versions' || typeof payload?.deployment_id !== 'string') return;
  await refreshDeploymentVersionStats(payload.deployment_id);
}

async function nullDeploymentVersionPointers(filters: Filter[]) {
  const params: unknown[] = [];
  const parts = filters.flatMap((filter) => {
    if (filter.kind !== 'eq') return [];
    params.push(filter.value);
    return [`${quoteIdentifier(filter.column)} = $${params.length}`];
  });
  if (parts.length === 0) return;
  await sql(`UPDATE deployments SET current_version_id = NULL WHERE ${parts.join(' AND ')}`, params);
}

function bytesOf(body: unknown) {
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  throw new Error('Unsupported upload body');
}

function asUint8Array(value: unknown) {
  if (value instanceof Uint8Array) return value;
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

export function isSafeStoragePath(storagePath: string) {
  return /^(html|qrcodes)\/[A-Za-z0-9._/-]+$/.test(storagePath) && !storagePath.includes('..');
}

export function hostedFileUrl(storagePath: string) {
  return `/api/hosted-files/deployments/${storagePath}`;
}

export async function readHostedFile(storagePath: string) {
  const rows = await sql<{ content_type: string; bytes: unknown }>(
    'SELECT content_type, bytes FROM hosted_files WHERE path = $1',
    [storagePath],
  );
  const row = rows[0];
  const bytes = row ? asUint8Array(row.bytes) : null;
  if (!row || !bytes) return null;
  return { contentType: row.content_type, bytes };
}

export async function removeHostedFiles(paths: string[]) {
  const safe = paths.filter(isSafeStoragePath);
  if (safe.length === 0) return;
  await sql('DELETE FROM hosted_files WHERE path = ANY($1::text[])', [safe]);
}

class HostedBucket {
  private readonly bucket: string;

  constructor(bucket: string) {
    this.bucket = bucket;
  }

  async upload(path: string, body: unknown, options?: { contentType?: string; upsert?: boolean }) {
    try {
      if (this.bucket !== 'deployments') throw new Error('Unsupported bucket');
      if (!isSafeStoragePath(path)) throw new Error('Invalid storage path');
      const bytes = bytesOf(body);
      const contentType = options?.contentType || 'application/octet-stream';
      if (options?.upsert) {
        await sql(
          `INSERT INTO hosted_files (path, content_type, bytes)
           VALUES ($1, $2, $3)
           ON CONFLICT (path) DO UPDATE SET content_type = EXCLUDED.content_type, bytes = EXCLUDED.bytes, updated_at = now()`,
          [path, contentType, bytes],
        );
      } else {
        await sql(
          'INSERT INTO hosted_files (path, content_type, bytes) VALUES ($1, $2, $3)',
          [path, contentType, bytes],
        );
      }
      return { data: { path }, error: null };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : 'Upload failed' } };
    }
  }

  async download(path: string) {
    try {
      const file = await readHostedFile(path);
      if (!file) return { data: null, error: { message: 'Object not found' } };
      const bytes = file.bytes;
      return {
        data: {
          size: bytes.byteLength,
          stream: () => {
            const copy = new ArrayBuffer(bytes.byteLength);
            new Uint8Array(copy).set(bytes);
            return new Blob([copy]).stream();
          },
        },
        error: null,
      };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : 'Download failed' } };
    }
  }

  async remove(paths: string[]) {
    try {
      await removeHostedFiles(paths);
      return { data: paths, error: null };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : 'Remove failed' } };
    }
  }

  async list(folder: string, options?: { limit?: number; offset?: number; search?: string }) {
    try {
      const prefix = folder.replace(/\/$/, '');
      const rows = await sql<{ path: string }>(
        'SELECT path FROM hosted_files WHERE path LIKE $1 ORDER BY path',
        [`${prefix}/%`],
      );
      const search = options?.search || '';
      const names = rows
        .map((row) => row.path.slice(prefix.length + 1).split('/')[0])
        .filter((name, index, all) => name && all.indexOf(name) === index)
        .filter((name) => !search || name.startsWith(search));
      const offset = options?.offset || 0;
      const limit = options?.limit ?? names.length;
      return { data: names.slice(offset, offset + limit).map((name) => ({ name })), error: null };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : 'List failed' } };
    }
  }

  getPublicUrl(path: string) {
    return { data: { publicUrl: hostedFileUrl(path) } };
  }
}

async function runRpc(fn: string, args: Record<string, unknown>): Promise<Result> {
  try {
    if (fn === 'increment_deployment_view_count') {
      await sql('UPDATE deployments SET view_count = COALESCE(view_count, 0) + 1 WHERE id = $1', [args.target_id]);
      return { data: null, error: null };
    }
    if (fn === 'increment_deployment_version_like_count' || fn === 'decrement_deployment_version_like_count') {
      const delta = fn.startsWith('increment') ? 1 : -1;
      const versions = await sql<{ deployment_id: string; like_count: number }>(
        `UPDATE deployment_versions
         SET like_count = GREATEST(COALESCE(like_count, 0) + $2, 0)
         WHERE id = $1
         RETURNING deployment_id, like_count`,
        [args.target_version_id, delta],
      );
      const version = versions[0];
      if (!version) return { data: [], error: null };
      const totals = await sql<{ like_count: number }>(
        `UPDATE deployments
         SET like_count = (
           SELECT COALESCE(SUM(like_count), 0)::int FROM deployment_versions WHERE deployment_id = $1
         )
         WHERE id = $1
         RETURNING like_count`,
        [version.deployment_id],
      );
      return {
        data: [{
          deployment_id: version.deployment_id,
          version_id: args.target_version_id,
          version_like_count: Number(version.like_count),
          deployment_like_count: Number(totals[0]?.like_count ?? 0),
        }],
        error: null,
      };
    }
    return { data: null, error: { message: `Unsupported function: ${fn}` } };
  } catch (error) {
    return dbError(error);
  }
}

export function createHostedClient() {
  return {
    from(table: string) {
      return new HostedQuery(table);
    },
    storage: {
      from(bucket: string) {
        return new HostedBucket(bucket);
      },
    },
    rpc(fn: string, args: Record<string, unknown> = {}) {
      return runRpc(fn, args);
    },
  };
}

let hostedClient: ReturnType<typeof createHostedClient> | null = null;

export function getHostedClient() {
  hostedClient ??= createHostedClient();
  return hostedClient;
}
