import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

type Status = 'open' | 'in_progress' | 'resolved' | 'closed';
type Priority = 'low' | 'normal' | 'high' | 'urgent';
type Ticket = { id: string; title: string; description: string; priority: Priority; assigned_agent_id: string | null; status: Status; revision: number; updated_at: string };
type Comment = { id: string; ticket_id: string; ticket_revision: number; body: string; actor_agent_id: string };
type Activity = { id: string; ticket_id: string; ticket_revision: number; kind: string; actor_agent_id: string; comment_id: string | null; changes: Array<{ field: string; from_value: string | null; to_value: string | null }> };
type Detail = { ticket: Ticket; comments: Comment[]; activity: Activity[]; allowed_transitions: Status[] };
type Queue = { items: Ticket[]; total: number; page: number; page_size: number; total_pages: number; summary: { by_status: Record<Status, number>; by_priority: Record<Priority, number>; unassigned_count: number; active_count: number } };
const headers = { Origin: 'http://127.0.0.1:8038', 'X-Requested-With': 'Project100' };
async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path); expect(response.ok()).toBe(true); return await response.json() as T;
}
async function create(request: APIRequestContext, title: string) {
  const response = await request.post('/api/tickets', { headers, data: { title, description: 'Fictional browser test ticket.', priority: 'normal', assigned_agent_id: null, actor_agent_id: 'a1' } });
  expect(response.status()).toBe(201); return await response.json() as Detail;
}
async function assertSummary(page: Page, queue: Queue) {
  const summary = page.getByRole('region', { name: 'Filtered queue summary', exact: true });
  for (const [status, label] of [['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved'], ['closed', 'Closed']] as const) {
    await expect(summary.getByRole('article').filter({ has: page.getByText(label, { exact: true }) }).locator('strong')).toHaveText(String(queue.summary.by_status[status]));
  }
  await expect(page.getByText(/^Active tickets\s+\d+$/)).toHaveText(`Active tickets ${queue.summary.active_count}`);
  await expect(page.getByText(/^Unassigned tickets\s+\d+$/)).toHaveText(`Unassigned tickets ${queue.summary.unassigned_count}`);
}
async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('table', { name: 'Support tickets for selected filters', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply filters', exact: true })).toBeEnabled();
}
async function openTicket(page: Page, id: string) {
  await page.getByLabel('Search tickets', { exact: true }).fill(id);
  await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
  await page.getByRole('button', { name: `Open ticket ${id}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Ticket details', exact: true })).toBeVisible();
}
async function mutation(page: Page, method: string, path: string, button: string) {
  const pending = page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === path);
  await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
  const response = await pending; expect(response.ok()).toBe(true); return await response.json() as Detail;
}
async function transition(page: Page, id: string, status: Status) {
  await page.getByRole('dialog').getByLabel('New status', { exact: true }).selectOption(status);
  return await mutation(page, 'PATCH', `/api/tickets/${id}/status`, 'Update status');
}

// Preserve the exact eight-ticket fixture for all three screenshot cases.
for (const width of [375, 768, 1440]) {
  test(`pristine ${width}px keyboard, accessibility, overflow and screenshot`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await open(page);
    const queue = await get<Queue>(request, '/api/tickets');
    expect(queue.items.map(ticket => ticket.id)).toEqual(['t2', 't1', 't6', 't3', 't5', 't8', 't4', 't7']);
    expect(queue).toMatchObject({ total: 8, summary: { by_status: { open: 3, in_progress: 2, resolved: 2, closed: 1 }, by_priority: { low: 2, normal: 3, high: 2, urgent: 1 }, active_count: 5, unassigned_count: 2 } });
    await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(8);
    await assertSummary(page, queue);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to support queue', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Create ticket', exact: true }).click();
    await expect(page.getByRole('dialog').getByLabel('Ticket title', { exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Open Demo sign-in screen loops', exact: true }).click();
    const seededDetail = page.getByRole('dialog', { name: 'Ticket details', exact: true });
    await expect(seededDetail).toContainText('Current revision 3');
    await expect(seededDetail).toContainText("<script>alert('demo')</script>");
    await seededDetail.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(errors).toEqual([]);
    await page.evaluate(() => document.fonts.ready); await page.evaluate(() => window.scrollTo(0, 0));
    await mkdir(resolve('../docs/screenshots'), { recursive: true });
    await page.screenshot({ path: resolve(`../docs/screenshots/helpdesk-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}

test('queue filters, summaries, empty results and pagination agree with actual API', async ({ page, request }) => {
  await open(page);
  await page.getByLabel('Status filter', { exact: true }).selectOption('open');
  await page.getByLabel('Priority filter', { exact: true }).selectOption('normal');
  await page.getByLabel('Assignee filter', { exact: true }).selectOption('unassigned');
  await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
  const filtered = await get<Queue>(request, '/api/tickets?status=open&priority=normal&assignee=unassigned');
  expect(filtered.items.map(ticket => ticket.id)).toEqual(['t3']);
  expect(filtered.summary).toMatchObject({ by_status: { open: 1, in_progress: 0, resolved: 0, closed: 0 }, by_priority: { low: 0, normal: 1, high: 0, urgent: 0 }, unassigned_count: 1, active_count: 1 });
  await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open ticket t3', exact: true })).toBeVisible();
  await assertSummary(page, filtered);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByLabel('Search tickets', { exact: true }).fill('SIGN-IN');
  await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
  expect((await get<Queue>(request, '/api/tickets?q=SIGN-IN')).items.map(ticket => ticket.id)).toEqual(['t2']);
  await expect(page.getByRole('button', { name: 'Open ticket t2', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open ticket t2', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText("<script>alert('demo')</script>");
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Search tickets', { exact: true }).fill('no-fictional-ticket-matches');
  await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(0);
  expect(await get<Queue>(request, '/api/tickets?q=no-fictional-ticket-matches')).toMatchObject({ total: 0, total_pages: 0 });
  await create(request, 'Ninth fictional queue ticket');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(8);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  const second = await get<Queue>(request, '/api/tickets?page=2');
  expect(second).toMatchObject({ total: 9, page: 2, total_pages: 2 });
  expect(second.items).toHaveLength(1);
  await assertSummary(page, second);
  await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(1);
  await expect(page.getByRole('button', { name: `Open ticket ${second.items[0].id}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Open ticket / })).toHaveCount(8);
});

test('browser creates, edits, assigns, comments, resolves, closes and reopens with exact activity', async ({ page, request }) => {
  await open(page);
  await page.getByLabel('Acting demo agent', { exact: true }).selectOption('a2');
  await page.getByRole('button', { name: 'Create ticket', exact: true }).click();
  const createDialog = page.getByRole('dialog', { name: 'Create ticket', exact: true });
  await createDialog.getByLabel('Ticket title', { exact: true }).fill('Fictional browser resolution');
  await createDialog.getByRole('textbox', { name: 'Ticket description', exact: true }).fill('A synthetic case for the complete support lifecycle.');
  await createDialog.getByLabel('Priority', { exact: true }).selectOption('high');
  await createDialog.getByLabel('Assigned agent', { exact: true }).selectOption('a1');
  const created = await mutation(page, 'POST', '/api/tickets', 'Create ticket');
  const id = created.ticket.id;
  expect(created).toMatchObject({ ticket: { status: 'open', revision: 1, assigned_agent_id: 'a1' }, comments: [], activity: [{ kind: 'created', ticket_revision: 1, actor_agent_id: 'a2' }] });
  const detail = page.getByRole('dialog', { name: 'Ticket details', exact: true });
  await expect(detail).toBeVisible();
  const literal = "Fictional progress note.\n<script>alert('literal')</script>";
  await detail.getByRole('textbox', { name: 'Comment text', exact: true }).fill(literal);
  await detail.getByLabel('Ticket title', { exact: true }).fill('Fictional browser resolution edited');
  await detail.getByLabel('Priority', { exact: true }).selectOption('urgent');
  await detail.getByLabel('Assigned agent', { exact: true }).selectOption('a3');
  await expect(detail.getByRole('button', { name: 'Update status', exact: true })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Add comment', exact: true })).toBeDisabled();
  const edited = await mutation(page, 'PUT', `/api/tickets/${id}`, 'Save ticket');
  expect(edited.ticket).toMatchObject({ revision: 2, priority: 'urgent', assigned_agent_id: 'a3' });
  expect(edited.activity[1].changes.map(change => change.field)).toEqual(['title', 'priority', 'assigned_agent_id']);
  await expect(detail.getByRole('textbox', { name: 'Comment text', exact: true })).toHaveValue(literal);
  expect((await transition(page, id, 'in_progress')).ticket.revision).toBe(3);
  const commented = await mutation(page, 'POST', `/api/tickets/${id}/comments`, 'Add comment');
  expect(commented.ticket.revision).toBe(4);
  expect(commented.comments[0]).toMatchObject({ ticket_id: id, ticket_revision: 4, body: literal, actor_agent_id: 'a2' });
  expect(commented.activity[3]).toMatchObject({ kind: 'commented', ticket_revision: 4, comment_id: commented.comments[0].id, changes: [] });
  await expect(detail).toContainText("<script>alert('literal')</script>");
  expect((await transition(page, id, 'resolved')).ticket.revision).toBe(5);
  expect((await transition(page, id, 'closed')).ticket.revision).toBe(6);
  const reopened = await transition(page, id, 'open');
  expect(reopened.ticket.revision).toBe(7);
  expect(reopened.activity.map(event => [event.ticket_revision, event.kind])).toEqual([[1, 'created'], [2, 'edited'], [3, 'status_changed'], [4, 'commented'], [5, 'status_changed'], [6, 'status_changed'], [7, 'status_changed']]);
  expect(reopened.activity.filter(event => event.kind === 'status_changed').map(event => event.changes[0].to_value)).toEqual(['in_progress', 'resolved', 'closed', 'open']);
  expect(await transition(page, id, 'open')).toEqual(reopened);
  expect(await get<Detail>(request, `/api/tickets/${id}`)).toEqual(reopened);
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.reload(); await openTicket(page, id);
  await expect(page.getByRole('dialog')).toContainText('Current revision 7');
  await expect(page.getByRole('dialog')).toContainText(literal);
});

test('stale editing preserves fields and comment draft until explicit latest reload', async ({ page, request }) => {
  const original = await create(request, 'Fictional stale ticket'); const id = original.ticket.id;
  await open(page); await openTicket(page, id);
  const detail = page.getByRole('dialog');
  await detail.getByRole('textbox', { name: 'Comment text', exact: true }).fill('Comment draft must survive the conflict.');
  await detail.getByLabel('Ticket title', { exact: true }).fill('Unsaved local field edit');
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('dialog', { name: 'Discard ticket drafts?', exact: true }).getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(detail.getByLabel('Ticket title', { exact: true })).toHaveValue('Unsaved local field edit');
  const remote = await request.put(`/api/tickets/${id}`, { headers, data: { title: 'Saved by another demo client', description: original.ticket.description, priority: 'high', assigned_agent_id: 'a3', actor_agent_id: 'a2', expected_revision: 1 } });
  expect(remote.status()).toBe(200);
  const rejected = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(`/tickets/${id}`));
  await detail.getByRole('button', { name: 'Save ticket', exact: true }).click();
  expect((await rejected).status()).toBe(409);
  await expect(detail.getByLabel('Ticket title', { exact: true })).toHaveValue('Unsaved local field edit');
  await expect(detail.getByRole('textbox', { name: 'Comment text', exact: true })).toHaveValue('Comment draft must survive the conflict.');
  await detail.getByText('Compare ticket fields', { exact: true }).click();
  await expect(detail).toContainText('Saved by another demo client');
  await detail.getByRole('button', { name: 'Reload latest and discard edits', exact: true }).click();
  await expect(detail.getByLabel('Ticket title', { exact: true })).toHaveValue('Saved by another demo client');
  await expect(detail.getByRole('textbox', { name: 'Comment text', exact: true })).toHaveValue('Comment draft must survive the conflict.');
  const saved = await mutation(page, 'POST', `/api/tickets/${id}/comments`, 'Add comment');
  expect(saved.ticket).toMatchObject({ revision: 3, title: 'Saved by another demo client' });
  expect(saved.comments[0].body).toBe('Comment draft must survive the conflict.');
  expect(saved.activity).toHaveLength(3);
});

test('unsupported transitions and invalid edits leave complete detail unchanged; contenders produce one event', async ({ request }) => {
  const original = await create(request, 'Fictional atomic lifecycle'); const id = original.ticket.id;
  const unsupported = await request.patch(`/api/tickets/${id}/status`, { headers, data: { status: 'closed', actor_agent_id: 'a1', expected_revision: 1 } });
  expect(unsupported.status()).toBe(422);
  expect(await get<Detail>(request, `/api/tickets/${id}`)).toEqual(original);
  const invalid = await request.put(`/api/tickets/${id}`, { headers, data: { title: 'Must not be saved', description: original.ticket.description, priority: 'urgent', assigned_agent_id: 'missing', actor_agent_id: 'a1', expected_revision: 1 } });
  expect(invalid.status()).toBe(404);
  expect(await get<Detail>(request, `/api/tickets/${id}`)).toEqual(original);
  const responses = await Promise.all(['a1', 'a2'].map(actor_agent_id => request.patch(`/api/tickets/${id}/status`, { headers, data: { status: 'in_progress', actor_agent_id, expected_revision: 1 } })));
  expect(responses.map(response => response.status()).sort()).toEqual([200, 409]);
  const changed = await get<Detail>(request, `/api/tickets/${id}`);
  expect(changed.ticket).toMatchObject({ status: 'in_progress', revision: 2 });
  expect(changed.activity).toHaveLength(2);
  const noOp = await request.patch(`/api/tickets/${id}/status`, { headers, data: { status: 'in_progress', actor_agent_id: 'a1', expected_revision: 2 } });
  expect(noOp.status()).toBe(200); expect(await noOp.json()).toEqual(changed);
  const staleSame = await request.patch(`/api/tickets/${id}/status`, { headers, data: { status: 'in_progress', actor_agent_id: 'a1', expected_revision: 1 } });
  expect(staleSame.status()).toBe(409);
  expect(await get<Detail>(request, `/api/tickets/${id}`)).toEqual(changed);
});

test('failed queue load and ticket save recover without losing the unsaved draft', async ({ page, request }) => {
  const original = await create(request, 'Fictional recovery ticket'); const id = original.ticket.id;
  const queuePattern = '**/api/tickets?*';
  await page.route(queuePattern, route => route.abort('failed'));
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.unroute(queuePattern);
  await page.getByRole('button', { name: 'Retry queue', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Support tickets for selected filters', exact: true })).toBeVisible();
  await openTicket(page, id);
  const path = `**/api/tickets/${id}`;
  await page.route(path, async route => { if (route.request().method() === 'PUT') await route.abort('failed'); else await route.continue(); });
  const detail = page.getByRole('dialog');
  await detail.getByLabel('Ticket title', { exact: true }).fill('Draft retained after network failure');
  await detail.getByRole('button', { name: 'Save ticket', exact: true }).click();
  await expect(detail.getByRole('alert')).toBeVisible();
  await expect(detail.getByLabel('Ticket title', { exact: true })).toHaveValue('Draft retained after network failure');
  expect(await get<Detail>(request, `/api/tickets/${id}`)).toEqual(original);
  await page.unroute(path);
  expect((await mutation(page, 'PUT', `/api/tickets/${id}`, 'Save ticket')).ticket).toMatchObject({ revision: 2, title: 'Draft retained after network failure' });
});
