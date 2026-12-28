import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes('localhost') ? false : { rejectUnauthorized: false } });

export async function initialize() {
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS tenants (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','tenant')), tenant_id BIGINT REFERENCES tenants(id));
      CREATE TABLE IF NOT EXISTS hosts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vms (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, tenant_id BIGINT NOT NULL REFERENCES tenants(id), vcpu INTEGER NOT NULL CHECK(vcpu > 0), ram_gb INTEGER NOT NULL CHECK(ram_gb > 0), image TEXT NOT NULL, host_id INTEGER REFERENCES hosts(id), status TEXT NOT NULL CHECK(status IN ('Running','Stopped','Terminated')), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS events (id BIGSERIAL PRIMARY KEY, vm_id BIGINT NOT NULL REFERENCES vms(id), tenant_id BIGINT NOT NULL REFERENCES tenants(id), kind TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now(), detail JSONB NOT NULL DEFAULT '{}'::jsonb);
      CREATE INDEX IF NOT EXISTS events_tenant_vm_idx ON events(tenant_id,vm_id,at,id);
      CREATE INDEX IF NOT EXISTS vms_host_status_idx ON vms(host_id,status);
      ALTER TABLE hosts ADD COLUMN IF NOT EXISTS powered_off BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE vms ADD COLUMN IF NOT EXISTS cpu_percent INTEGER NOT NULL DEFAULT 0 CHECK(cpu_percent BETWEEN 0 AND 100);
      ALTER TABLE vms ADD COLUMN IF NOT EXISTS group_id BIGINT;
      CREATE TABLE IF NOT EXISTS scaling_groups (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, tenant_id BIGINT NOT NULL REFERENCES tenants(id), vcpu INTEGER NOT NULL CHECK(vcpu > 0), ram_gb INTEGER NOT NULL CHECK(ram_gb > 0), image TEXT NOT NULL, threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 100), max_size INTEGER NOT NULL CHECK(max_size > 0), created_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
    for (let id = 1; id <= config.hostCount; id++) await client.query('INSERT INTO hosts(id,name) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, `Host ${id}`]);
    await client.query('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING', ['placement', config.defaultPlacement]);
  } finally { client.release(); }
}

export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(9172601)');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
