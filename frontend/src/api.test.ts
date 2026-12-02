import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, detailSchema, filterParams, messageFor, queueSchema, TicketError, ticketSchema } from './api';
import type { Detail, Filters, TicketInput } from './api';
import fixtures from './test-fixtures.json';

const filters: Filters = { q: '', status: '', priority: '', assignee: 'all', page: 1, page_size: 8 };
const detail = () => detailSchema.parse(structuredClone(fixtures.detail));
const openDetail = () => detailSchema.parse(structuredClone(fixtures.openDetail));
const queue = () => queueSchema.parse(structuredClone(fixtures.queue));
const input: TicketInput = { title: 'Synthetic ticket', description: 'Plain text only.', priority: 'high', assigned_agent_id: 'a1', actor_agent_id: 'a2' };
function respond(body: unknown, status = 200) {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}
beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe('real seeded response contracts', () => {
  it('accepts real queue and complete ticket histories with literal comments', () => {
    expect(queue().items.map(ticket => ticket.id)).toEqual(['t2', 't1', 't6', 't3', 't5', 't8', 't4', 't7']);
    expect(queue().summary).toEqual({ by_status: { open: 3, in_progress: 2, resolved: 2, closed: 1 }, by_priority: { low: 2, normal: 3, high: 2, urgent: 1 }, unassigned_count: 2, active_count: 5 });
    expect(detail().comments[0].body).toContain("<script>alert('demo')</script>");
    expect(openDetail().activity).toHaveLength(1);
    expect(detailSchema.parse(fixtures.closedDetail).allowed_transitions).toEqual(['open']);
  });

  it('rejects inconsistent assignment names and invalid revision quantities', () => {
    expect(ticketSchema.safeParse({ ...openDetail().ticket, assigned_agent_name: null }).success).toBe(false);
    for (const revision of [0, 1.5, 501, '1', true]) {
      expect(ticketSchema.safeParse({ ...openDetail().ticket, revision }).success).toBe(false);
    }
  });

  it('rejects missing history revisions and cross-ticket events', () => {
    const missing = detail(); missing.activity.splice(1, 1);
    expect(detailSchema.safeParse(missing).success).toBe(false);
    const foreign = detail(); foreign.activity[1].ticket_id = 'different-ticket';
    expect(detailSchema.safeParse(foreign).success).toBe(false);
  });

  it('requires every comment and its event to share ticket, revision and identifier', () => {
    const wrongRevision = detail(); wrongRevision.comments[0].ticket_revision = 2;
    expect(detailSchema.safeParse(wrongRevision).success).toBe(false);
    const wrongTicket = detail(); wrongTicket.comments[0].ticket_id = 'different-ticket';
    expect(detailSchema.safeParse(wrongTicket).success).toBe(false);
    const orphan = detail(); orphan.activity[2].comment_id = 'unknown-comment';
    expect(detailSchema.safeParse(orphan).success).toBe(false);
  });

  it('rejects duplicate history and comment identifiers', () => {
    const repeatedEvent = detail(); repeatedEvent.activity[1].id = repeatedEvent.activity[0].id;
    expect(detailSchema.safeParse(repeatedEvent).success).toBe(false);
    const repeatedComment = detail(); repeatedComment.comments.push(repeatedComment.comments[0]);
    expect(detailSchema.safeParse(repeatedComment).success).toBe(false);
  });

  it('rejects lifecycle options or change kinds inconsistent with the saved state', () => {
    expect(detailSchema.safeParse({ ...detail(), allowed_transitions: ['closed'] }).success).toBe(false);
    const wrongChange = detail(); wrongChange.activity[1].changes[0].field = 'description';
    expect(detailSchema.safeParse(wrongChange).success).toBe(false);
    const wrongKind = detail(); wrongKind.activity[1].kind = 'edited';
    expect(detailSchema.safeParse(wrongKind).success).toBe(false);
  });

  it('rejects inconsistent pooled counts, pagination and duplicate queue rows', () => {
    const active = queue(); active.summary.active_count = 4;
    expect(queueSchema.safeParse(active).success).toBe(false);
    const priority = queue(); priority.summary.by_priority.urgent += 1;
    expect(queueSchema.safeParse(priority).success).toBe(false);
    expect(queueSchema.safeParse({ ...queue(), total_pages: 2 }).success).toBe(false);
    const duplicates = queue(); duplicates.items[1] = duplicates.items[0];
    expect(queueSchema.safeParse(duplicates).success).toBe(false);
  });

  it('serializes literal search text and omits absent status/priority filters', () => {
    const empty = filterParams(filters);
    expect(Object.fromEntries(empty)).toEqual({ page: '1', page_size: '8', assignee: 'all' });
    const selected = filterParams({ ...filters, q: 'demo & status=closed', status: 'open', priority: 'urgent', assignee: 'unassigned', page: 2 });
    expect(new URLSearchParams(selected.toString()).get('q')).toBe('demo & status=closed');
    expect(selected.get('status')).toBe('open');
    expect(selected.get('priority')).toBe('urgent');
    expect(selected.get('assignee')).toBe('unassigned');
  });
});

describe('typed HTTP client', () => {
  it('reads validated agents, filtered queue and ticket detail with abort signals', async () => {
    const signal = new AbortController().signal;
    respond(fixtures.agents); respond(fixtures.queue); respond(fixtures.detail);
    expect(await api.agents(signal)).toEqual(fixtures.agents);
    expect(await api.tickets(filters, signal)).toEqual(fixtures.queue);
    expect(await api.detail('t2', signal)).toEqual(fixtures.detail);
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/agents', expect.objectContaining({ signal }));
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/tickets?page=1&page_size=8&assignee=all', expect.objectContaining({ signal }));
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/tickets/t2', expect.objectContaining({ signal }));
  });

  it('sends create/edit/status bodies with the displayed revision and fictional actor', async () => {
    respond(fixtures.openDetail, 201); respond(fixtures.openDetail); respond(fixtures.detail);
    await api.create(input);
    await api.edit(openDetail().ticket, input);
    await api.status(detail().ticket, 'in_progress', 'a3');
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/tickets', expect.objectContaining({ method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Project100' } }));
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/tickets/t1', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ ...input, expected_revision: 1 }) }));
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/tickets/t2/status', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ status: 'in_progress', expected_revision: 3, actor_agent_id: 'a3' }) }));
  });

  it('requires a new linked revision after comment submission', async () => {
    const next: Detail = detail(); next.ticket.revision = 4;
    next.comments.push({ ...next.comments[0], id: 'c2', ticket_revision: 4, body: 'Another fictional comment.' });
    next.activity.push({ ...next.activity[2], id: 't2-event-4', ticket_revision: 4, comment_id: 'c2' });
    respond(next);
    expect(await api.comment(detail().ticket, 'Another fictional comment.', 'a2')).toEqual(next);
    expect(fetch).toHaveBeenCalledWith('/api/tickets/t2/comments', expect.objectContaining({ method: 'POST', body: JSON.stringify({ body: 'Another fictional comment.', expected_revision: 3, actor_agent_id: 'a2' }) }));
    respond(fixtures.detail);
    await expect(api.comment(detail().ticket, 'Repeated submission.', 'a2')).rejects.toThrow('unexpected data');
  });

  it('rejects a mismatched ticket or an impossible successful revision jump', async () => {
    respond(fixtures.detail);
    await expect(api.detail('another/id')).rejects.toThrow('unexpected data');
    expect(fetch).toHaveBeenCalledWith('/api/tickets/another%2Fid', expect.anything());
    const stale = { ...ticketSchema.parse(fixtures.closedDetail.ticket), revision: 1 };
    respond(fixtures.closedDetail);
    await expect(api.edit(stale, input)).rejects.toThrow('unexpected data');
  });

  it('preserves a validated latest snapshot on a stale write conflict', async () => {
    respond({ detail: 'Ticket changed; review the latest revision.', latest: fixtures.detail }, 409);
    const failure: unknown = await api.edit(detail().ticket, input).then(() => null, error => error);
    expect(failure).toBeInstanceOf(TicketError);
    expect(failure).toMatchObject({ status: 409, latest: fixtures.detail });
  });

  it('rejects missing or cross-ticket conflict snapshots', async () => {
    respond({ detail: 'Conflict' }, 409);
    await expect(api.edit(detail().ticket, input)).rejects.toThrow('unexpected conflict data');
    respond({ detail: 'Conflict', latest: fixtures.openDetail }, 409);
    await expect(api.edit(detail().ticket, input)).rejects.toThrow('unexpected conflict data');
  });

  it('uses bounded error messages for validation and malformed server failures', async () => {
    respond({ detail: [{ input: 'invalid', msg: 'bad value' }] }, 422);
    await expect(api.create(input)).rejects.toThrow('Check the submitted fields');
    respond({ detail: 'Mutation origin rejected' }, 403);
    await expect(api.create(input)).rejects.toThrow('Mutation origin rejected');
    vi.mocked(fetch).mockResolvedValueOnce(new Response('not JSON', { status: 500 }));
    await expect(api.detail('t2')).rejects.toThrow('could not complete this request (500)');
  });

  it('reports network failures and rejects malformed successful data', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network unavailable'));
    await expect(api.agents()).rejects.toThrow('Network unavailable');
    respond({ items: [] });
    await expect(api.tickets(filters)).rejects.toThrow('unexpected data');
    expect(messageFor(new Error('Retry later'))).toBe('Retry later');
    expect(messageFor(null)).toContain('drafts are unchanged');
  });
});
