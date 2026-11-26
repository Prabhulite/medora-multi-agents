# Medora HMS – VRSI Multi Speciality Hospital

Hospital management software: patient registration (numeric UHID), appointments and OP queue, doctor
consultation on a tablet with digital prescriptions, patient history, pharmacy, OP/IP billing with the hospital
letterhead, inpatient admissions and discharge summaries, laboratory, radiology, operation theatre, emergency,
nursing, vaccination, medical certificates, reports, and user/role/department administration.

Two web portals share one API and one MySQL database:

| Part | Folder | Default local address |
|---|---|---|
| API (Node.js + Express + TypeORM) | `backend/` | http://localhost:5163 |
| Admin / reception / billing portal | `admin-frontend/` (code in `frontend/src`) | http://localhost:5164 |
| Doctor portal (tablet) | `doctor-frontend/` | http://127.0.0.1:5165/doctor |

## Requirements

- Node.js 20 or newer, npm
- MySQL 8

## Install and run (single PC / LAN server)

```bash
cp backend/.env.example backend/.env     # then edit: DB_*, JWT_SECRET, SUPER_ADMIN_*
npm run install:all
npm run db:setup                          # creates the database, applies migrations, creates the super admin
npm run dev                               # API + both portals
```

To fill the VRSI hospital profile (name, address, logo) in one step: `npm --prefix backend run db:hospital-profile`.

Sign in with the `SUPER_ADMIN_USERNAME` / `SUPER_ADMIN_PASSWORD` from `backend/.env`, then set up, in order:
Hospital Profile (letterhead, GSTIN, logo) → Departments → Doctors (with fees) → Users and roles (link each
doctor's login under Doctors → Account) → Services → Medicines → Wards, beds and room rates.

**Tablets on the hospital Wi-Fi:** start the doctor portal so it listens on the network, e.g.
`npm --prefix frontend run dev:doctor -- --host 0.0.0.0`, then open `http://<server-ip>:5165` on the tablet.

## Deploy with Docker

```bash
cp .env.example .env                      # fill in every value
docker compose up -d --build
```

The API applies database migrations and creates the super admin on start. The admin portal is served on
`FRONTEND_PORT` (80) and the doctor portal on `DOCTOR_FRONTEND_PORT` (8081). Set `BIND_ADDRESS=0.0.0.0` in `.env`
to reach them from other computers and tablets on the network. Production mode expects HTTPS addresses in
`APP_URL`, `FRONTEND_URL` and `DOCTOR_FRONTEND_URL` (put the portals behind an HTTPS reverse proxy).

Health checks: `GET /health` (process up) and `GET /health/ready` (database reachable).

## Backup and restore

From `backend/`:

```bash
npm run db:backup                              # writes backups/<database>-<time>.sql plus a checksum manifest
npm run db:restore -- <backup.sql> <new_database_name>
```

Take a backup every day and keep copies off the server.

## Database changes

The schema is managed by migrations in `backend/src/database/migrations` (`synchronize` is off).
`npm --prefix backend run migration:run` applies pending migrations after an update.

## Checks

```bash
npm --prefix frontend run build
npm --prefix backend run build
npm --prefix backend run test:integration   # needs a reachable MySQL; uses a temporary database
```
