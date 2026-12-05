// Único lugar da API que lê process.env (gate G5).
import { z } from 'zod'

const vazioVira = (v: unknown) => (v === '' ? undefined : v)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.preprocess(vazioVira, z.string().optional()),
  PORT: z.preprocess(vazioVira, z.coerce.number().int().positive().default(4000)),
  JWT_SECRET: z.preprocess(vazioVira, z.string().default('dev-secret')),
  AI_MODE: z.preprocess(vazioVira, z.string().default('fake')),
  OPENAI_API_KEY: z.preprocess(vazioVira, z.string().optional()),
  UPLOAD_DIR: z.preprocess(vazioVira, z.string().default('/tmp/balcao/uploads')),
  TRIAGE_INTERVAL_MS: z.preprocess(vazioVira, z.coerce.number().int().positive().default(2000)),
  CORS_ORIGIN: z.preprocess(vazioVira, z.string().default('http://localhost:5173')),
  API_PUBLIC_URL: z.preprocess(vazioVira, z.string().optional()),
})

const parsed = schema.parse(process.env)

export const env = {
  ...parsed,
  API_PUBLIC_URL: parsed.API_PUBLIC_URL ?? `http://localhost:${parsed.PORT}`,
  CORS_ORIGINS: parsed.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean),
}

export function requireDatabaseUrl(): string {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL não configurada (rode npm run up na raiz do repositório)')
  }
  return env.DATABASE_URL
}
