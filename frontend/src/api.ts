import { z } from 'zod';
const count = z.number().int().safe().nonnegative(); const id = z.string().min(1); const timestamp = z.iso.datetime({ offset: true });
export const statuses = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const priorities = ['low', 'normal', 'high', 'urgent'] as const;
export type Status = typeof statuses[number]; export type Priority = typeof priorities[number];
const statusSchema = z.enum(statuses); const prioritySchema = z.enum(priorities);
export const transitions: Record<Status, Status[]> = { open: ['in_progress'], in_progress: ['open', 'resolved'], resolved: ['in_progress', 'closed'], closed: ['open'] };
const revision = count.min(1).max(500);
export const agentSchema = z.object({ id, name: z.string().min(1) });
export const ticketSchema = z.object({ id, title: z.string().min(1).max(160), description: z.string().max(10000), priority: prioritySchema, assigned_agent_id: id.nullable(), assigned_agent_name: z.string().min(1).nullable(), status: statusSchema, revision, created_at: timestamp, updated_at: timestamp }).refine(ticket => (ticket.assigned_agent_id === null) === (ticket.assigned_agent_name === null), 'Assignment identifier and display name must agree.');
export const commentSchema = z.object({ id, ticket_id: id, ticket_revision: revision, body: z.string().min(1).max(4000), actor_agent_id: id, actor_name: z.string().min(1), created_at: timestamp });
const changeSchema = z.object({ field: z.enum(['title', 'description', 'priority', 'assigned_agent_id', 'status']), from_value: z.string().nullable(), to_value: z.string().nullable() });
const activitySchema = z.object({ id, ticket_id: id, ticket_revision: revision, kind: z.enum(['created', 'edited', 'status_changed', 'commented']), actor_agent_id: id, actor_name: z.string().min(1), created_at: timestamp, changes: z.array(changeSchema), comment_id: id.nullable() });
const unique = (ids: string[]) => new Set(ids).size === ids.length;
export const detailSchema = z.object({ ticket: ticketSchema, comments: z.array(commentSchema).max(200), activity: z.array(activitySchema).min(1).max(500), allowed_transitions: z.array(statusSchema) }).refine(detail => {
  const { ticket, comments, activity } = detail;
  return activity.length === ticket.revision && unique(activity.map(event => event.id)) && unique(comments.map(comment => comment.id)) && detail.allowed_transitions.length === transitions[ticket.status].length && detail.allowed_transitions.every(status => transitions[ticket.status].includes(status)) && unique(detail.allowed_transitions) &&
    activity.every((event, index) => event.ticket_id === ticket.id && event.ticket_revision === index + 1 && (index === 0 ? event.kind === 'created' : event.kind !== 'created') && unique(event.changes.map(change => change.field)) && (event.kind === 'commented' ? event.changes.length === 0 && event.comment_id !== null && comments.some(comment => comment.id === event.comment_id && comment.ticket_revision === event.ticket_revision) : event.comment_id === null && event.changes.length > 0) && (event.kind !== 'status_changed' || event.changes.length === 1 && event.changes[0].field === 'status') && (event.kind !== 'edited' || event.changes.every(change => change.field !== 'status'))) &&
    comments.every((comment, index) => comment.ticket_id === ticket.id && comment.ticket_revision <= ticket.revision && (!index || comments[index - 1].ticket_revision < comment.ticket_revision) && activity.some(event => event.kind === 'commented' && event.comment_id === comment.id && event.ticket_revision === comment.ticket_revision));
}, 'Ticket revisions, comments, activity links, and allowed transitions must agree.');
export const queueSchema = z.object({ items: z.array(ticketSchema).max(50), total: count, page: count.min(1), page_size: count.min(1).max(50), total_pages: count, summary: z.object({ by_status: z.object({ open: count, in_progress: count, resolved: count, closed: count }), by_priority: z.object({ low: count, normal: count, high: count, urgent: count }), unassigned_count: count, active_count: count }) }).refine(queue => unique(queue.items.map(ticket => ticket.id)) && queue.items.length <= Math.min(queue.total, queue.page_size) && queue.total_pages === Math.ceil(queue.total / queue.page_size) && Object.values(queue.summary.by_status).reduce((a, b) => a + b, 0) === queue.total && Object.values(queue.summary.by_priority).reduce((a, b) => a + b, 0) === queue.total && queue.summary.unassigned_count <= queue.total && queue.summary.active_count === queue.summary.by_status.open + queue.summary.by_status.in_progress, 'Filtered queue totals must agree.');
export type Agent = z.infer<typeof agentSchema>; export type Ticket = z.infer<typeof ticketSchema>; export type Detail = z.infer<typeof detailSchema>; export type Queue = z.infer<typeof queueSchema>;
export type TicketInput = { title: string; description: string; priority: Priority; assigned_agent_id: string | null; actor_agent_id: string };
export type Filters = { q: string; status: Status | ''; priority: Priority | ''; assignee: string; page: number; page_size: number };
export class TicketError extends Error { constructor(message: string, public status: number, public latest?: Detail) { super(message); this.name = 'TicketError'; } }
async function request<T>(path: string, schema: z.ZodType<T>, options: RequestInit = {}, expectedId?: string): Promise<T> {
  const response = await fetch(`/api${path}`, { ...options, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Project100', ...options.headers } });
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    if (response.status === 409 && expectedId) {
      const parsed = z.object({ detail: z.string(), latest: detailSchema }).safeParse(data);
      if (!parsed.success || parsed.data.latest.ticket.id !== expectedId) throw new Error('The server returned unexpected conflict data. Your drafts are unchanged.');
      throw new TicketError(parsed.data.detail, 409, parsed.data.latest);
    }
    const detail = typeof data === 'object' && data !== null && 'detail' in data ? data.detail : null;
    throw new TicketError(typeof detail === 'string' ? detail : Array.isArray(detail) ? 'Check the submitted fields and supported limits, then try again.' : `The server could not complete this request (${response.status}). Please retry.`, response.status);
  }
  const body: unknown = await response.json(); const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error('The server returned unexpected data. Please retry.'); return parsed.data;
}
const encoded = encodeURIComponent;
const related = (ticket: Ticket) => detailSchema.refine(detail => detail.ticket.id === ticket.id && (detail.ticket.revision === ticket.revision || detail.ticket.revision === ticket.revision + 1), 'Returned ticket must match the requested revision.');
export function filterParams(filters: Filters) { const params = new URLSearchParams({ page: String(filters.page), page_size: String(filters.page_size), assignee: filters.assignee }); if (filters.q) params.set('q', filters.q); if (filters.status) params.set('status', filters.status); if (filters.priority) params.set('priority', filters.priority); return params; }
export const api = {
  agents: (signal?: AbortSignal) => request('/agents', z.array(agentSchema), { signal }),
  tickets: (filters: Filters, signal?: AbortSignal) => request(`/tickets?${filterParams(filters)}`, queueSchema, { signal }),
  detail: (ticketId: string, signal?: AbortSignal) => request(`/tickets/${encoded(ticketId)}`, detailSchema.refine(detail => detail.ticket.id === ticketId), { signal }),
  create: (input: TicketInput) => request('/tickets', detailSchema, { method: 'POST', body: JSON.stringify(input) }),
  edit: (ticket: Ticket, input: TicketInput) => request(`/tickets/${encoded(ticket.id)}`, related(ticket), { method: 'PUT', body: JSON.stringify({ ...input, expected_revision: ticket.revision }) }, ticket.id),
  status: (ticket: Ticket, status: Status, actorId: string) => request(`/tickets/${encoded(ticket.id)}/status`, related(ticket), { method: 'PATCH', body: JSON.stringify({ status, expected_revision: ticket.revision, actor_agent_id: actorId }) }, ticket.id),
  comment: (ticket: Ticket, body: string, actorId: string) => request(`/tickets/${encoded(ticket.id)}/comments`, detailSchema.refine(detail => detail.ticket.id === ticket.id && detail.ticket.revision === ticket.revision + 1), { method: 'POST', body: JSON.stringify({ body, expected_revision: ticket.revision, actor_agent_id: actorId }) }, ticket.id),
};
export const messageFor = (error: unknown) => error instanceof Error ? error.message : 'Unable to reach the server. Your drafts are unchanged.';
