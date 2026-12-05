import { Ticket, TicketCategory, TicketPriority } from '../domain/ticket'
import { TicketRepository } from '../repositories/ticket-repository'

export type Classifier = (ticket: { title: string; description: string }) => Promise<{ category: TicketCategory; priority: TicketPriority }>

export class TriageService {
  constructor(
    private tickets: Pick<TicketRepository, 'findPendingTriage' | 'update'>,
    private classify: Classifier,
  ) {}

  async runOnce(batchSize = 10) {
    const pending: Ticket[] = await this.tickets.findPendingTriage(batchSize)
    for (const ticket of pending) {
      try {
        const result = await this.classify(ticket)
        await this.tickets.update(ticket.id, { category: result.category, priority: result.priority, triageStatus: 'done' })
        console.log(`chamado ${ticket.id} triado: ${result.category}/${result.priority}`)
      } catch (err) {
        console.log(`falha na triagem do chamado ${ticket.id}: ${err instanceof Error ? err.message : String(err)}`)
        await this.tickets.update(ticket.id, { triageStatus: 'failed' })
      }
    }
  }
}
