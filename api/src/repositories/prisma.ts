import { PrismaClient } from '@prisma/client'
import { env, requireDatabaseUrl } from '../config/env'

export const prisma = new PrismaClient({
  datasources: { db: { url: requireDatabaseUrl() } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
})
