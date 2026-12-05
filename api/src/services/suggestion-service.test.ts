import { describe, expect, it } from 'vitest'
import { SuggestionService } from './suggestion-service'
import { AppError } from '../domain/errors'
import { CurrentUser, Ticket } from '../domain/ticket'

const ticket = { id: 't1', customerId: 'c1', title: 'Erro no login', description: 'Não entra' } as Ticket

const tickets = {
  getById: async (_user: CurrentUser, id: string) => {
    if (id !== ticket.id) throw new AppError(404, 'not_found', 'Chamado não encontrado')
    return ticket
  },
}

describe('SuggestionService', () => {
  const users = { findById: async () => null }
  const service = new SuggestionService(tickets, users, async (input) => `oi ${input.customerName}: ${input.title}`)

  it('cliente não pede sugestão', async () => {
    await expect(service.suggestReply({ id: 'c1', role: 'customer' }, 't1')).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  })

  it('usa "cliente" quando o autor não existe mais', async () => {
    expect(await service.suggestReply({ id: 'a1', role: 'agent' }, 't1')).toBe('oi cliente: Erro no login')
  })

  it('chamado inexistente vira 404', async () => {
    await expect(service.suggestReply({ id: 'a1', role: 'admin' }, 'x')).rejects.toMatchObject({ status: 404 })
  })
})
