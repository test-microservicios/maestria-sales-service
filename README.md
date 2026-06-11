# maestria-sales-service

Standalone polyrepo for the sales service. gRPC server that processes
checkout payments and asynchronously emits `course.purchased` events
to RabbitMQ. Owns the `maestria_sales` PostgreSQL database.

This repo is part of the `test-microservicios` polyrepo platform. The
topology hub is [maestria-architecture](https://github.com/test-microservicios/maestria-architecture).

## Overview

| Field | Value |
|-------|-------|
| Runtime | Node.js 22 (NestJS 11 microservice) |
| Transport | gRPC, port `50055` + RabbitMQ publisher on `sales_queue` |
| Proto package | `sales` (gRPC) + `course.purchased` event (RMQ emit) |
| Contracts | [maestria-grpc-contracts](https://github.com/test-microservicios/maestria-grpc-contracts) — `sales.proto` mirrored in `contracts/` |
| Persistence | PostgreSQL via Prisma — **owns** the `maestria_sales` database |
| Auth | None. Auth0 validation lives in `maestria-api-gateway` only. |

## Publisher side of the event flow

This service is the **publisher** side of the platform's asynchronous
sales → enrollment event flow:

```
sales-service ──(RMQ "sales_queue", emit "course.purchased")──▶ enrollment-service
```

`SalesService.simulateCheckout` does the following on a successful
payment:

1. Writes a `Transaction` row to the `maestria_sales` database
   (Prisma `transaction.create`).
2. For each `courseId` in the purchase, emits a `course.purchased`
   event onto the `sales_queue` queue via the `RABBITMQ_SERVICE`
   `ClientProxy` registered in `app.module.ts`.

The broker (RabbitMQ) is provided by `maestria-infra` on the external
`maestria_network`. The queue is `durable: true` so the message
survives broker restarts and reaches `maestria-enrollment-service`
on its next consumer iteration.

## Persistence boundary

This service **owns** the `maestria_sales` PostgreSQL database. It
does not share a DB with any other service. This is the per-service
database topology defined in the platform-architecture design
(replacing the monorepo's shared-DB-with-per-service-schema
approach).

| Resource | Owner |
|----------|-------|
| `maestria_catalog` | `maestria-catalog-service` |
| `maestria_enrollment` | `maestria-enrollment-service` |
| `maestria_sales` | `maestria-sales-service` (this repo) |

The `maestria-infra` repo provisions these databases on first boot.
See [maestria-infra README](https://github.com/test-microservicios/maestria-infra#databases-provisioned-on-first-boot).

### Schema management

The Prisma schema is the service's contract for its data model. It is
pushed via `npx prisma db push`:

- In CI, on every push / pull request, against an ephemeral
  `postgres:15` service container with `POSTGRES_DB=maestria_sales`.
- In local docker compose, by running the same command against the
  `maestria-infra` postgres host before bringing this service up.

There is no central `db-init` service in the polyrepo. Each service
owns its schema lifecycle.

## Local development

```bash
# 1. Start shared infra (postgres on :5432, plus rabbitmq, minio)
docker network create maestria_network
docker compose -f <maestria-infra>/docker-compose.yml up -d

# 2. Push the Prisma schema to maestria_sales
DATABASE_URL=postgresql://udemy_admin:udemy_password@localhost:5432/maestria_sales \
  npx prisma db push

# 3. Start the service
DATABASE_URL=postgresql://udemy_admin:udemy_password@localhost:5432/maestria_sales \
  RABBITMQ_URL=amqp://guest:guest@localhost:5672 \
  npm run start:dev
```

The service expects `sales.proto` at `contracts/sales.proto` (default
`PROTO_PATH=contracts`) or at whatever `PROTO_PATH` you set in the
environment.

## Build

```bash
npm run build
```

Produces `dist/main.js` ready to run with `node dist/main`. The
Prisma client is generated at build time inside the Docker image.

## Docker

```bash
docker compose up --build
```

The standalone image:

- Listens on `:50055` (gRPC) and connects to RabbitMQ on
  `amqp://guest:guest@rabbitmq:5672` (set via `RABBITMQ_URL`).
- Reads `DATABASE_URL` from the compose environment; the default DSN
  targets the `maestria_sales` database on the `maestria-infra`
  postgres host.
- Reads protos from `/app/protos/` (populated from `contracts/` at
  build time).
- Joins the external `maestria_network` from `maestria-infra`.

## CI

`.github/workflows/ci.yml` runs:

1. `npm ci` — install dependencies.
2. `npx prisma generate` — generate the Prisma client.
3. `npx prisma db push` — push the schema to an ephemeral
   `postgres:15` service container with `POSTGRES_DB=maestria_sales`.
   This is the polyrepo replacement for the monorepo's `db-init`
   central service.
4. `npm test` — `jest` unit tests + the structural `autonomy.test.js`
   and `contracts-sync.test.js` suites, with `DATABASE_URL` pointing
   at the ephemeral postgres.
5. `docker build` — standalone image build.
6. Boot smoke test — starts the image, opens a TCP socket on 50055,
   confirms the gRPC port is listening.

## Contract sync

`contracts/sales.proto` and `contracts/index.ts` are byte-equal
mirrors of the source files in
[maestria-grpc-contracts](https://github.com/test-microservicios/maestria-grpc-contracts).
`test/contracts-sync.test.js` enforces that locally.

## Repository layout

```
maestria-sales-service/
├── contracts/              # sales.proto + generated index.ts (local copy)
├── prisma/
│ └── schema.prisma         # owns the maestria_sales schema
├── src/                    # NestJS source
│ ├── main.ts               # proto path -> join(cwd, 'contracts')
│ ├── app.module.ts         # RABBITMQ_SERVICE ClientProxy (publisher)
│ ├── app.controller.ts     # gRPC controller
│ ├── app.controller.spec.ts
│ └── sales.service.ts      # PrismaClient + rabbitClient.emit
├── test/                   # jest test suites (autonomy + contracts-sync)
├── Dockerfile              # standalone (no monorepo prefix paths)
├── docker-compose.yml      # joins external maestria_network
├── .github/workflows/ci.yml
└── README.md
```
