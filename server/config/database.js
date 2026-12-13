const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const filename = path.resolve(process.env.DATABASE_FILE || './server/data/itam.sqlite');
fs.mkdirSync(path.dirname(filename), { recursive: true });
const db = new Database(filename);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS permissions (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS role_permissions (role_id INTEGER NOT NULL REFERENCES roles(id), permission_id INTEGER NOT NULL REFERENCES permissions(id), PRIMARY KEY(role_id,permission_id));
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, role_id INTEGER NOT NULL REFERENCES roles(id), department_id INTEGER REFERENCES departments(id), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS asset_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS assets (id INTEGER PRIMARY KEY, asset_tag TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category_id INTEGER REFERENCES asset_categories(id), brand TEXT DEFAULT '', model TEXT DEFAULT '', serial_number TEXT UNIQUE, description TEXT DEFAULT '', purchase_date TEXT, purchase_price REAL DEFAULT 0, supplier TEXT DEFAULT '', warranty_expiration TEXT, condition TEXT NOT NULL DEFAULT 'Good', status TEXT NOT NULL DEFAULT 'Available', department_id INTEGER REFERENCES departments(id), location TEXT DEFAULT '', assigned_user_id INTEGER REFERENCES users(id), qr_token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status); CREATE INDEX IF NOT EXISTS idx_assets_category ON assets(category_id); CREATE INDEX IF NOT EXISTS idx_assets_department ON assets(department_id);
CREATE TABLE IF NOT EXISTS asset_assignments (id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), user_id INTEGER REFERENCES users(id), department_id INTEGER REFERENCES departments(id), assigned_by INTEGER REFERENCES users(id), assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expected_return TEXT, returned_at TEXT, notes TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS asset_transfers (id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), from_department_id INTEGER REFERENCES departments(id), to_department_id INTEGER REFERENCES departments(id), transferred_by INTEGER REFERENCES users(id), transferred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, notes TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS maintenance_requests (id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), requested_by INTEGER REFERENCES users(id), technician_id INTEGER REFERENCES users(id), title TEXT NOT NULL, description TEXT DEFAULT '', type TEXT NOT NULL DEFAULT 'Corrective', priority TEXT NOT NULL DEFAULT 'Medium', status TEXT NOT NULL DEFAULT 'Pending', scheduled_date TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS maintenance_records (id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES maintenance_requests(id), performed_by INTEGER REFERENCES users(id), work_performed TEXT NOT NULL, cost REAL DEFAULT 0, completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS warranties (id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), provider TEXT DEFAULT '', reference TEXT DEFAULT '', start_date TEXT, expiration_date TEXT NOT NULL, notes TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), title TEXT NOT NULL, message TEXT NOT NULL, type TEXT DEFAULT 'info', read_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id INTEGER, details TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const roles = ['Administrator', 'IT Manager', 'IT Technician', 'Employee'];
const roleInsert = db.prepare('INSERT OR IGNORE INTO roles(name) VALUES(?)');
roles.forEach((r) => roleInsert.run(r));
const categories = ['Computers', 'Printers', 'Networking', 'Servers', 'Mobile Devices', 'Software', 'Other'];
const categoryInsert = db.prepare('INSERT OR IGNORE INTO asset_categories(name) VALUES(?)');
categories.forEach((c) => categoryInsert.run(c));

module.exports = db;
