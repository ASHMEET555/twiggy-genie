import { useIsolatedTestDatabase } from "@twiggy/db";

process.env.EVAL_RATE_LIMIT_PER_MIN = "10000";
process.env.EVAL_GLOBAL_RATE_LIMIT_PER_MIN = "10000";
process.env.CHAT_RATE_LIMIT_PER_MIN = "10000";
process.env.APP_ENCRYPTION_KEY ??= "phase8-test-key";

await useIsolatedTestDatabase();
