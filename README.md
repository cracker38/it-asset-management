# Northstar ITAM

An IT asset management application built with React, Vite, Node.js, Express, and SQLite.

## Requirements

- Node.js 22.x
- npm

## Start locally

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and set a long random `JWT_SECRET`, the initial administrator email/password, and the client origin.
3. Start client and API together: `npm run dev`
4. Open `http://localhost:5173`. The API listens on port 4000.

At server startup, the initial administrator is inserted only when its email is not already present. Passwords are bcrypt hashed. The SQLite database is created at `server/data/itam.sqlite` and is excluded from version control. The schema initializes idempotently and enables foreign keys.

## Production build

Run `npm run build`, set `NODE_ENV=production`, then run `npm start`. Express serves the built client and REST API. Configure HTTPS and a strong `JWT_SECRET` at the hosting layer.

## Docker

Docker Engine and the Compose plugin are required. Set `JWT_SECRET` to a random secret of at least 32 characters and set `ADMIN_PASSWORD` in the ignored `.env` file. Start the production container with `docker compose up --build -d`, then open `http://localhost:4000`. Set `ITAM_CLIENT_ORIGIN` if users access the app from another host or domain. The application runs as an unprivileged user, and SQLite persists in the named `itam_data` volume. View logs with `docker compose logs -f itam`; stop it with `docker compose down`. The data volume remains after stopping the service. To delete the database too, remove the volume with `docker compose down --volumes`.

## Kubernetes with Minikube

The manifests in `k8s/` deploy one application replica with a persistent volume claim for SQLite. A single replica is intentional because SQLite is not a multi-writer cluster database. Install `kubectl` and Minikube, then run:

```sh
minikube start
minikube image build -t itam-system:local .
kubectl apply -f k8s/00-namespace.yaml
kubectl create secret generic itam-secrets -n itam \
  --from-env-file=<(grep -E '^(JWT_SECRET|ADMIN_EMAIL|ADMIN_PASSWORD)=' .env) \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -k k8s/
kubectl rollout status deployment/itam -n itam
kubectl port-forward -n itam service/itam 18080:4000
```

Keep the port-forward command running in its terminal and open `http://localhost:18080` in your browser. The port-forward is kept in the foreground so it stops when you press Ctrl+C. The secret command reads the three seed/auth values from the ignored local `.env` file without adding them to the Kubernetes manifests. To inspect logs, run `kubectl logs -n itam deployment/itam`. The SQLite file is stored in the `itam-data` PVC; deleting the namespace or PVC deletes that data. This Minikube deployment is for development and evaluation, not a highly available production database setup.

### Prometheus availability monitoring

The same Kustomize bundle deploys Prometheus and the Prometheus Blackbox Exporter in the `monitoring` namespace. It probes the Vercel login page and Render API health endpoint every 30 seconds, retaining seven days of samples in a 2 GB PVC. After applying the manifests, wait for both deployments:

```sh
kubectl rollout status deployment/blackbox-exporter -n monitoring
kubectl rollout status deployment/prometheus -n monitoring
kubectl port-forward -n monitoring service/prometheus 9090:9090
```

Keep the port-forward terminal open and browse to `http://localhost:9090`. In **Graph**, query `probe_success` for current availability (`1` means responding successfully, `0` means the probe failed). Use `probe_http_status_code` for the returned status and `probe_duration_seconds` for response time. The `service` label distinguishes `vercel-frontend` from `render-api`. Prometheus is exposed only inside the cluster; use the local port-forward to view it.

### Grafana dashboard

Grafana is provisioned with the Prometheus data source and an ITAM availability dashboard. Before applying the Kubernetes bundle for the first time, create its admin password Secret:

```sh
kubectl create secret generic grafana-admin -n monitoring \
  --from-literal=admin-password='<choose-a-strong-password>'
kubectl apply -k k8s/
kubectl rollout status deployment/grafana -n monitoring
kubectl port-forward -n monitoring service/grafana 3000:3000
```

Keep the port-forward terminal open and browse to `http://localhost:3000`. Sign in as `admin` with the password stored in the Secret. Open **Dashboards → ITAM → ITAM Availability** for endpoint status, probe duration, HTTP status, and one-hour availability. Grafana stores its configuration in a 1 GiB PVC. To rotate the admin password, update the Secret and reset Grafana's admin credential as described in Grafana's documentation.

## GitHub workflow

Use a short feature branch for changes and open a pull request against `main`. The GitHub Actions workflow in `.github/workflows/ci.yml` runs `npm ci` and `npm run build` for pushes and pull requests. Merge after the check succeeds. Repository secrets and the local `.env` file are not required by the build and must not be committed.

## Vercel frontend and Render API

The Vercel project uses the repository root, the Vite preset, `npm ci`, `npm run build`, and `dist`. `vercel.json` supplies these settings and rewrites client-side routes to the React entry page. Once the Render service is created, set the Vercel environment variable `VITE_API_BASE_URL` to `https://<render-service>.onrender.com/api` for Production, Preview, and Development as appropriate, then redeploy. Set the Render `CLIENT_ORIGIN` variable to the Vercel production origin (for example, `https://<project>.vercel.app`).

`render.yaml` defines the Express API and a persistent disk mounted at `/var/data`, which is the path used by SQLite. Render's persistent disks require a paid web service; without one, SQLite data on Render's default filesystem is ephemeral. The Blueprint prompts for `ADMIN_PASSWORD` and `CLIENT_ORIGIN`; set the latter to the deployed Vercel origin. Set `JWT_SECRET` through the generated Blueprint value. Because a disk is attached, the service remains single-instance and deploys include a brief restart.

If creating the Render service manually with the Docker runtime, use the repository root and its `Dockerfile`, leave Root Directory blank, and add a persistent disk mounted at `/data`. Set `DATABASE_FILE=/data/itam.sqlite`, `CLIENT_ORIGIN` to the exact Vercel origin, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and a strong `JWT_SECRET`. Render provides `PORT` to the container. Set the Render health check path to `/api/health`.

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
