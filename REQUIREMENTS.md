# Requirements: credentials and services this project still needs

The code for these features is written, but some features do not work for real until an
outside service and its credentials are provided. This file lists each one: what does not work
today, what we need, and who must provide it.

**How to use this file:** when a credential is ready, tick the box and write who holds it.
Never write the real secret value in this file or anywhere in git. Give secrets to the developer
privately; they go into AWS Secrets Manager (deployed) or a local `.env` file (development).

Last checked against the code: 2026-12-08.

## Summary

| #   | Need                         | What does not work without it                                   | Status                 |
| --- | ---------------------------- | --------------------------------------------------------------- | ---------------------- |
| 1   | SMS provider + DLT           | OTP and SMS never reach a real phone                            | ☐ Not provided         |
| 2   | Email provider               | OTP, reset-password and invitation emails never reach an inbox  | ☐ Not provided         |
| 3   | File storage (S3)            | Uploaded files and generated reports are lost on restart        | ☐ Not provided         |
| 4   | Payment gateway              | Students cannot really pay; no money is collected               | ☐ Not provided         |
| 5   | CAPTCHA keys                 | Enquiry form is hidden; staging/production backend will not start | ☐ Not provided       |
| 6   | WhatsApp provider (optional) | WhatsApp screens show "not available"                           | ☐ Not provided         |
| 7   | AWS account + infrastructure | Nothing can be deployed to staging or production                | ☐ Not provided         |
| 8   | Domain names + HTTPS         | No public URL; login cookies and email links need HTTPS         | ☐ Not provided         |
| 9   | Generated secrets            | Backend will not start without them                             | ☐ Not generated        |
| 10  | GitHub deploy settings       | The deploy pipeline cannot run                                  | ☐ Not configured       |
| 11  | Organization ID + first admin | Student registration returns 503; nobody can sign in as admin  | ☐ Not done             |
| 12  | SSO / identity provider (optional) | Nothing today. Only needed if schools want SSO login       | ☐ Not decided          |
| 13  | Redis (ElastiCache)          | No shared cache: exam papers, dashboards and settings are read from PostgreSQL on every request | ☐ Not provided |
| 14  | Message broker (AWS SQS, optional) | Nothing breaks: the queue runs on PostgreSQL. Needed only if SQS is chosen as the broker | ☐ Not decided |

Items 1–4 and 6 are in **mock mode** today (`INTEGRATIONS_MODE=mock`). In mock mode the app
behaves as if the message was sent or the payment was made, but nothing leaves the server. For
each of them, two things are needed: the credentials below, **and** developer work to write the
live adapter (the code currently has only the mock one).

---

## 1. SMS provider (OTP to mobile number)

**Today:** OTP codes are created and saved, but no SMS is sent. In local development the code
can be read at `GET /__dev/outbox`. On a real phone nothing arrives.

**Features blocked:** mobile OTP during student registration, forgot-password by SMS code,
SMS notifications to students, school-student SMS.

**What we need:**

- [ ] Decision: which SMS provider (examples for India: MSG91, Twilio, AWS SNS, Gupshup)
- [ ] Provider account with credit / billing enabled
- [ ] API key (auth key) and API base URL
- [ ] Sender ID (the 6-letter header, e.g. `OESEXM`)
- [ ] **DLT registration (mandatory for SMS in India):**
  - [ ] DLT Principal Entity ID
  - [ ] Approved Sender ID (header) on the DLT portal
  - [ ] Approved DLT Template ID for each SMS text (OTP, password reset, notifications).
        The app refuses to activate an SMS template without one (`SMS_DLT_REQUIRED=true`).
- [ ] Webhook secret for delivery reports: `MESSAGING_WEBHOOK_SECRET` (32+ characters, we
      generate it; the same value is entered in the provider's dashboard)

**Provided by:** client / business owner (DLT needs company documents and takes several days).

## 2. Email provider

**Today:** no email leaves the server. Locally, emails can be read at `GET /__dev/outbox`.

**Features blocked:** email OTP during registration, reset-password link, admin invitation
emails (school onboarding), enquiry notifications, email templates / test emails, report emails.

**What we need:**

- [ ] Decision: which email provider (AWS SES fits the AWS hosting; others: SendGrid, Mailgun)
- [ ] Provider account moved out of sandbox mode (SES starts in sandbox and only sends to
      verified addresses)
- [ ] API key or SMTP username + password
- [ ] "From" address, e.g. `no-reply@<our-domain>`
- [ ] Domain verified with the provider: SPF, DKIM and DMARC DNS records added (needs DNS access)
- [ ] Webhook secret for delivery / bounce events: `EMAIL_WEBHOOK_SECRET` (32+ characters)
- [ ] List of people who receive "new enquiry" emails: `CONTACT_NOTIFY_EMAILS`

**Provided by:** client (domain / DNS access) + developer (provider setup).

## 3. File storage

**Today:** files are kept in server memory only. They disappear when the server restarts and are
not shared between two server instances.

**Features blocked:** school logos, student profile photos, bulk upload files (students,
questions via Excel/CSV), generated reports and exports (results, financial, performance).

**What we need:**

- [ ] AWS S3 bucket (private) in `ap-south-1`, one per environment
- [ ] Access for the backend: an IAM role on the ECS task (preferred, no keys), or an access
      key ID + secret access key
- [ ] Decision: how long files are kept (retention)

**Provided by:** whoever owns the AWS account.

## 4. Payment gateway

**Today:** checkout is simulated. No money is collected and no real payment page opens.

**Features blocked:** student fee payment from the student dashboard (students stay in
`PENDING_PAYMENT`), real revenue numbers in revenue and financial reports.

**What we need:**

- [ ] Decision: which gateway (examples for India: Razorpay, PayU, Cashfree, Stripe)
- [ ] Merchant account with KYC completed (business PAN, GST, bank account)
- [ ] **Test** key ID + key secret (for development and staging)
- [ ] **Live** key ID + key secret (for production)
- [ ] Webhook signing secret, and our webhook URL registered in the gateway dashboard
- [ ] Decisions: fee amounts, currency, refund rules

**Provided by:** client / business owner (KYC can take 1–2 weeks, start early).

## 5. CAPTCHA (public enquiry form)

**Today:** the backend accepts only a mock token. The frontend hides the enquiry form when no
site key is set. This one already has live code: only the keys are missing. The backend
**refuses to start** in staging and production while `CAPTCHA_PROVIDER=mock`.

**What we need:**

- [ ] Decision: provider. Supported: Cloudflare Turnstile, hCaptcha, Google reCAPTCHA (v2 checkbox)
- [ ] Site key (public) → frontend `VITE_CAPTCHA_PROVIDER` + `VITE_CAPTCHA_SITE_KEY`
- [ ] Secret key → backend `CAPTCHA_PROVIDER` + `CAPTCHA_SECRET_KEY`
- [ ] Our domain names added to the allowed list in the CAPTCHA dashboard

**Provided by:** developer (all three have a free plan); needs the final domain name.

## 6. WhatsApp provider (optional)

**Today:** disabled (`WHATSAPP_INTEGRATION_ENABLED=false`). WhatsApp screens say "not available".

**What we need (only if WhatsApp messages are wanted):**

- [ ] WhatsApp Business account, verified with Meta
- [ ] Provider (Meta Cloud API directly, or a partner such as Twilio / Gupshup / MSG91)
- [ ] Phone number ID and access token
- [ ] Message templates approved by Meta
- [ ] Webhook secret (shared with SMS: `MESSAGING_WEBHOOK_SECRET`)

**Provided by:** client / business owner.

## 7. AWS account and infrastructure

The hosting design is decided (AWS Mumbai `ap-south-1`), but the infrastructure has not been
created yet and is not in this repository.

**What we need:**

- [ ] AWS account with billing enabled, and admin access for the developer
- [ ] RDS PostgreSQL 17 database → `DATABASE_URL` (plus the RDS CA certificate for TLS)
- [ ] ECR repository (Docker images)
- [ ] ECS Fargate cluster + service + task definition
- [ ] Application Load Balancer with an HTTPS certificate
- [ ] VPC, private subnets, security groups
- [ ] Secrets Manager entries for every secret in this file
- [ ] S3 bucket for environment config files (`CONFIG_BUCKET`), separate from the bucket in section 3
- [ ] Frontend hosting (e.g. S3 + CloudFront) — not decided in the docs yet
- [ ] IAM role for GitHub Actions deploys (OIDC, no stored keys)

**Provided by:** client (account + billing) + developer / DevOps (setup).

## 8. Domain names and HTTPS

**What we need:**

- [ ] Domain name bought, with access to its DNS settings
- [ ] Frontend URL, e.g. `https://exam.<domain>`
- [ ] API URL, e.g. `https://api.<domain>`
- [ ] HTTPS certificates (free through AWS Certificate Manager)

These URLs are then set in: `CORS_ALLOWED_ORIGINS`, `AUTH_PASSWORD_RESET_URL`,
`AUTH_INVITATION_URL` (backend) and `VITE_API_BASE_URL` (frontend).

**Provided by:** client.

## 9. Secrets we generate ourselves

No outside service needed. The developer generates these, one set per environment.

- [ ] `COOKIE_SECRET` — 32+ random characters. Generate with:
      `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
- [ ] `EMAIL_WEBHOOK_SECRET` — 32+ random characters (see section 2)
- [ ] `MESSAGING_WEBHOOK_SECRET` — 32+ random characters (see sections 1 and 6)
- [ ] Database password (inside `DATABASE_URL`)

## 10. GitHub deploy settings

Set as GitHub **environment variables** (not secrets) for `staging` and `production`. Names are
read by `.github/workflows/backend-deploy.yml`:

- [ ] `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`
- [ ] `ECR_REPOSITORY`
- [ ] `ECS_CLUSTER`, `ECS_SERVICE`, `ECS_TASK_FAMILY`, `ECS_CONTAINER_NAME`
- [ ] `ECS_SUBNETS`, `ECS_SECURITY_GROUPS`
- [ ] `CONFIG_BUCKET`, `PUBLIC_BASE_URL`
- [ ] GitHub Environment `production` with required reviewers (who approves a production deploy?)

## 11. First-time data setup

- [ ] `AUTH_REGISTRATION_ORGANIZATION_ID` — the organization that self-registered students join.
      Student registration returns **503** while this is empty. Local demo value is in
      `oes-backend/.env.example`; production needs the real organization's ID.
- [ ] First admin accounts, created with `npm run auth:create-user` (there is no sign-up for
      admins). We need the name, email and mobile of each first admin.

## 12. SSO / identity provider (optional)

Only a mock exists and no feature uses it today. Needed only if schools or the organization want
to sign in with Google / Microsoft / their own SSO. If yes: OAuth client ID, client secret and
redirect URLs from that provider.

## 13. Redis cache (AWS ElastiCache)

**Today:** the code is written ([oes-backend/docs/caching.md](oes-backend/docs/caching.md)), but
with `REDIS_URL` unset the cache is off. Everything still works: exam papers, configuration,
dashboards and settings are read from PostgreSQL on every request. That is fine for development
but does not meet the exam-day target of 1,000+ concurrent students.

**What we need (from whoever owns the AWS account, item 7):**

- An ElastiCache for Redis (or Valkey) replication group in the same VPC: private subnets only,
  security group that admits only the API tasks, in-transit encryption **on**, at-rest encryption
  **on**, an AUTH token, one replica with Multi-AZ automatic failover. A `cache.t4g.medium`
  primary is the starting size (to confirm by load test).
- Secrets Manager entries: `REDIS_URL` = `rediss://default:<AUTH token>@<primary endpoint>:6379`
  and `INTERNAL_HEALTH_TOKEN` (32+ random characters, for the internal `/health/redis` probe).
- CloudWatch alarms on evictions, memory, and the log message `exam paper pre-warm incomplete`.


## 14. Message broker (AWS SQS, optional)

**Today:** background work (exam evaluation, emails and SMS, bulk uploads, report exports) goes
through a message queue whose default broker is PostgreSQL itself
([oes-backend/docs/message-queue.md](oes-backend/docs/message-queue.md)). It needs nothing from
anyone and is the recommended start.

**Only if the tech lead chooses SQS instead (decision 6 below):**

- Four standard queues per environment, each with a redrive policy to its own dead-letter queue:
  `oes-prod-exam-evaluation`, `oes-prod-notifications`, `oes-prod-bulk-uploads`,
  `oes-prod-reports` (and the same with `oes-staging-`). Server-side encryption on.
- An IAM policy on the API/worker task role allowing send, receive, delete, change visibility and
  get attributes on `oes-prod-*` only, and an SQS VPC endpoint.
- No secret is needed: `QUEUE_URL` (`https://sqs.ap-south-1.amazonaws.com/<account-id>/`) is plain
  configuration.
- CloudWatch alarms on the age of the oldest message and on any message in a dead-letter queue.

---

## Local development: what works with no credentials

Everything can be tested locally without any item above:

- Database: `docker compose up -d` inside `oes-backend` (PostgreSQL on port 5432)
- OTP codes and emails: open `http://localhost:8080/__dev/outbox` to read them
- CAPTCHA: mock token, or the provider's published test keys
- Payments, storage, WhatsApp: mock
- Redis: leave `REDIS_URL` empty (cache off), or run a local `redis-server` and set
  `REDIS_URL=redis://localhost:6379`

## Decisions still open

These block the work above and need an answer from the client / tech lead:

1. Which providers for SMS, email and payments? (sections 1, 2, 4)
2. Is WhatsApp needed for the first release? (section 6)
3. Where is the frontend hosted? (section 7)
4. ~~Is Redis wanted?~~ Yes for caching (section 13). Still open: should rate limits and sessions
   also move to Redis? Until then rate limits are counted per server instance, not across all.
5. How long must uploaded files, results and logs be kept? (India DPDP Act 2023)
6. Message broker: keep PostgreSQL (default, nothing to provision) or move to SQS? (section 14)
