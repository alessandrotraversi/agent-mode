import express from 'express'
import cors from 'cors'
import { env } from '../config/env'
import { AuthService } from '../services/auth-service'
import { TicketService } from '../services/ticket-service'
import { AttachmentService } from '../services/attachment-service'
import { StatsService } from '../services/stats-service'
import { HealthService } from '../services/health-service'
import { SuggestionService } from '../services/suggestion-service'
import { healthRoutes } from './routes/health'
import { authRoutes } from './routes/auth'
import { ticketRoutes } from './routes/tickets'
import { attachmentRoutes } from './routes/attachments'
import { statsRoutes } from './routes/stats'
import { errorHandler, notFoundHandler } from './errors'

// A camada HTTP recebe os serviços prontos; quem monta tudo é o main.ts.
export type AppServices = {
  auth: AuthService
  tickets: TicketService
  attachments: AttachmentService
  stats: StatsService
  health: HealthService
  suggestions: SuggestionService
}

export function createApp(services: AppServices) {
  const app = express()

  app.use(cors({ origin: env.CORS_ORIGINS.length === 1 ? env.CORS_ORIGINS[0] : env.CORS_ORIGINS }))
  app.use(express.json())

  app.use('/api/health', healthRoutes(services.health))
  app.use('/api/auth', authRoutes(services.auth))
  app.use('/api/tickets', ticketRoutes(services.tickets, services.attachments, services.suggestions))
  app.use('/api/attachments', attachmentRoutes(services.attachments))
  app.use('/api/stats', statsRoutes(services.stats))

  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
