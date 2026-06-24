# Talabatk API

Express REST API for the Talabatk food delivery platform.

## Prerequisites

- [Node.js](https://nodejs.org/)
- [Docker](https://www.docker.com/)

## Getting Started

### 1. Start the database

```bash
docker compose up -d
```

This starts a MySQL 8.0 instance on port **3307** and a MinIO (S3-compatible storage) instance with a web console at [http://localhost:9001](http://localhost:9001) (login: `minioadmin` / `minioadmin`). A `talabatk` bucket is created automatically.

### 2. Set up environment variables

```bash
cp .env.example .env
```

Edit `.env` if you need to change any values. The defaults work out of the box with the Docker Compose setup.

### 3. Install dependencies

```bash
npm install
```

### 4. Run database migrations

```bash
npm run db:migrate
```

Run this once after setting up the database and again any time you pull new migrations.

### 5. Run the dev server

```bash
npm run dev
```

The API will be available at `http://localhost:4000`.

## Useful Commands

| Command                     | Description                                   |
| --------------------------- | --------------------------------------------- |
| `npm run dev`               | Start dev server (nodemon)                    |
| `npm start`                 | Start production server                       |
| `npm run db:migrate`        | Apply pending Sequelize migrations            |
| `npm run db:migrate:undo`   | Roll back the most recent Sequelize migration |
| `npm run db:migrate:status` | Show migration status                         |
| `npm run lint:fix`          | Lint and autofix                              |
| `npm run format`            | Format with Prettier                          |
| `docker compose up -d`      | Start MySQL + MinIO                           |
| `docker compose down`       | Stop MySQL + MinIO                            |
| `docker compose logs -f`    | Tail container logs                           |

## Running Migrations on DigitalOcean App Platform

Recommended setup: create a dedicated **Job** component for migrations and set its trigger to
**Before every deploy**. This makes migrations run once per deployment before the API service is
started.

Use these settings for the job:

- Same repository and branch as the API service
- Source directory: `api`
- Build command: `npm install`
- Run command: `npm run db:migrate`
- Job trigger: `Before every deploy`
- Same runtime environment variables as the API service (`DB_HOST`, `DB_PORT`, `DB_NAME`,
  `DB_USER`, `DB_PASS`, `DB_DIALECT`, `DB_TIMEZONE`, and any `.env` values needed by your DB client)

This is safer than bundling migrations into `npm start`, because App Platform may run multiple app
instances while a deploy is happening, but the PRE_DEPLOY job runs as a single deployment step.
