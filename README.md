# Northstar ITAM

An IT asset management application built with React, Vite, Node.js, Express, and SQLite.

## Requirements

- Node.js 20 or newer
- npm

## Start locally

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and set a long random `JWT_SECRET`, the initial administrator email/password, and the client origin.
3. Start client and API together: `npm run dev`
4. Open `http://localhost:5173`. The API listens on port 4000.

At server startup, the initial administrator is inserted only when its email is not already present. Passwords are bcrypt hashed. The SQLite database is created at `server/data/itam.sqlite` and is excluded from version control. The schema initializes idempotently and enables foreign keys.

## Production build

Run `npm run build`, set `NODE_ENV=production`, then run `npm start`. Express serves the built client and REST API. Configure HTTPS and a strong `JWT_SECRET` at the hosting layer.

## GitHub workflow

Use a short feature branch for changes and open a pull request against `main`. The GitHub Actions workflow in `.github/workflows/ci.yml` runs `npm ci` and `npm run build` for pushes and pull requests. Merge after the check succeeds. Repository secrets and the local `.env` file are not required by the build and must not be committed.

## Jenkins

Create a Pipeline or Multibranch Pipeline job that loads the repository's `Jenkinsfile`. The Jenkins agent needs Git, Node.js 20 or newer, npm, and native build tools (`python3`, `make`, and a C/C++ compiler) for SQLite dependencies. The pipeline installs from `package-lock.json`, builds the React client, and archives `dist/` after successful builds. For deployment jobs, provide `JWT_SECRET` and the admin seed values through Jenkins Credentials; do not store secrets in the Jenkinsfile or repository.

## Implemented modules

- JWT login, public self-registration as Employee, current-user lookup, password change, bcrypt password storage, login/registration rate limiting, Helmet, CORS, and role checks.
- SQLite dashboard metrics, asset inventory and filtering, asset detail pages, and generated downloadable QR codes.
- Department and category management, user and role management, assignment and return history, maintenance requests and status flow.
- Warranty expiry dashboard view, audit log, inventory CSV and PDF exports.

## API outline

- `/api/auth/*` — sign in, current user, password change
- `/api/dashboard` — database-backed totals, distribution, recent assets, and expiring warranty view
- `/api/assets`, `/api/categories`, `/api/departments`, `/api/users`
- `/api/assignments`, `/api/maintenance`, `/api/qr/:id`, `/api/audit`
- `/api/reports/assets.csv` and `/api/reports/assets.pdf`

All protected routes require `Authorization: Bearer <token>`. Roles are Administrator, IT Manager, IT Technician, and Employee. Employees can view their assigned assets and create maintenance requests for them. Administrative routes enforce permissions on the server.

Self-registration always assigns the Employee role. Administrators can create accounts with any of the four roles from People & Access; users cannot select or elevate their own role.

## Data and backup

Back up the configured SQLite file while the application is stopped, or use SQLite's online backup API for a live copy. Avoid committing `.env`, the database file, or backups containing organization data.
