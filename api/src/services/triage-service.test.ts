import { describe, expect, it } from 'vitest'
import { TriageService } from './triage-service'
import { Ticket } from '../domain/ticket'
import { TicketUpdate } from '../repositories/ticket-repository'

function pendente(id: string, title: string): Ticket {
  const now = new Date()
  return { id, title, description: 'descrição', status: 'open', category: null, priority: null, triageStatus: 'pending', customerId: 'c1', assigneeId: null, createdAt: now, updatedAt: now }
}

describe('TriageService', () => {
  it('marca done quando classifica e failed quando a IA falha', async () => {
    const updates: [string, TicketUpdate][] = []
    const repo = {
      findPendingTriage: async () => [pendente('t1', 'Fatura'), pendente('t2', '[falha-ia]')],
      update: async (id: string, data: TicketUpdate) => {
        updates.push([id, data])
        return pendente(id, '')
      },
    }
    const service = new TriageService(repo, async (t) => {
      if (t.title.includes('[falha-ia]')) throw new Error('falhou')
      return { category: 'billing', priority: 'urgent' }
    })
    await service.runOnce()
    expect(updates).toEqual([
      ['t1', { category: 'billing', priority: 'urgent', triageStatus: 'done' }],
      ['t2', { triageStatus: 'failed' }],
    ])
  })
})
