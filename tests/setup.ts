// Runs before every test file. Points Prisma at the dedicated test database.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://droplink@127.0.0.1:5433/droplink_test?schema=public";
process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? "test-auth-secret-0123456789abcdef0123456789abcdef";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
process.env.CKB_RPC_URL = process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/";
// Port 1 is never used: unit/integration tests always inject a mock Fiber adapter.
process.env.FIBER_RPC_URL = "http://127.0.0.1:1";
process.env.FIBER_PAYMENT_POLL_TIMEOUT_MS = "50";
process.env.FIBER_PAYMENT_RECONCILE_GRACE_MS = "0";
