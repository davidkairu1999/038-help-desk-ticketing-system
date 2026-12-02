import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { api, detailSchema, queueSchema } from './api';
import type { Queue } from './api';
import fixtures from './test-fixtures.json';

const queue = () => queueSchema.parse(structuredClone(fixtures.queue));
const openDetail = () => detailSchema.parse(structuredClone(fixtures.openDetail));
const defaults = { q: '', status: '', priority: '', assignee: 'all', page: 1, page_size: 8 };
beforeEach(() => {
  vi.spyOn(api, 'agents').mockResolvedValue(fixtures.agents);
  vi.spyOn(api, 'tickets').mockResolvedValue(queue());
  vi.spyOn(api, 'detail').mockResolvedValue(openDetail());
});
afterEach(() => vi.restoreAllMocks());
async function start() { const view = render(<App />); await screen.findByRole('table', { name: 'Support tickets for selected filters' }); return view; }

describe('support queue application', () => {
  it('displays API totals, stable queue order and fictional agent semantics', async () => {
    await start(); const summary = screen.getByRole('region', { name: 'Filtered queue summary' });
    expect([...summary.querySelectorAll('article strong')].map(node => node.textContent)).toEqual(['3', '2', '2', '1']);
    expect(screen.getAllByRole('button', { name: /^Open ticket t/ }).map(button => button.getAttribute('aria-label'))).toEqual(['Open ticket t2', 'Open ticket t1', 'Open ticket t6', 'Open ticket t3', 'Open ticket t5', 'Open ticket t8', 'Open ticket t4', 'Open ticket t7']);
    expect(screen.getByText('These labels are not authentication.', { exact: false })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled(); expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });
  it('applies all queue filters together, then clears them to defaults', async () => {
    await start(); const user = userEvent.setup(); await user.type(screen.getByRole('searchbox', { name: 'Search tickets' }), '  demo & text  ');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status filter' }), 'open'); await user.selectOptions(screen.getByRole('combobox', { name: 'Priority filter' }), 'high'); await user.selectOptions(screen.getByRole('combobox', { name: 'Assignee filter' }), 'unassigned');
    await user.click(screen.getByRole('button', { name: 'Apply filters' })); await waitFor(() => expect(api.tickets).toHaveBeenLastCalledWith({ q: 'demo & text', status: 'open', priority: 'high', assignee: 'unassigned', page: 1, page_size: 8 }, expect.any(AbortSignal)));
    await user.click(screen.getByRole('button', { name: 'Clear filters' })); await waitFor(() => expect(api.tickets).toHaveBeenLastCalledWith(defaults, expect.any(AbortSignal))); expect(screen.getByRole('searchbox', { name: 'Search tickets' })).toHaveValue('');
  });
  it('requests the next page while retaining whole-filter summary counts', async () => {
    const first = queue(); first.total = 9; first.total_pages = 2; first.summary.by_status.open = 4; first.summary.by_priority.high = 3; first.summary.active_count = 6;
    const second = { ...first, page: 2, items: [openDetail().ticket] }; vi.mocked(api.tickets).mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(first);
    await start(); const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Next page' })); await screen.findByText('Page 2 of 2 · 9 filtered tickets');
    expect(api.tickets).toHaveBeenLastCalledWith({ ...defaults, page: 2 }, expect.any(AbortSignal)); expect(screen.getAllByRole('button', { name: /^Open ticket t/ })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Filtered queue summary' }).querySelector('article strong')).toHaveTextContent('4'); expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Previous page' })); await screen.findByText('Page 1 of 2 · 9 filtered tickets');
  });
  it('shows the genuine empty result and can recover a failed queue request', async () => {
    vi.mocked(api.tickets).mockRejectedValueOnce(new Error('Queue connection lost')).mockResolvedValueOnce({ items: [], total: 0, page: 1, page_size: 8, total_pages: 0, summary: { by_status: { open: 0, in_progress: 0, resolved: 0, closed: 0 }, by_priority: { low: 0, normal: 0, high: 0, urgent: 0 }, active_count: 0, unassigned_count: 0 } });
    render(<App />); expect(await screen.findByRole('alert')).toHaveTextContent('Queue connection lost'); await userEvent.click(screen.getByRole('button', { name: 'Retry queue' })); expect(await screen.findByText('No tickets match these filters.')).toBeInTheDocument(); expect(screen.getByText('No pages · 0 filtered tickets')).toBeInTheDocument();
  });
  it('creates with the selected fictional actor and opens the saved ticket', async () => {
    vi.spyOn(api, 'create').mockResolvedValue(openDetail()); await start(); const user = userEvent.setup(); await user.selectOptions(screen.getByRole('combobox', { name: 'Acting demo agent' }), 'a3'); await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    const dialog = screen.getByRole('dialog', { name: 'Create ticket' }); await user.type(within(dialog).getByRole('textbox', { name: 'Ticket title' }), 'Synthetic created request'); await user.click(within(dialog).getByRole('button', { name: 'Create ticket' }));
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Synthetic created request', actor_agent_id: 'a3' })); await screen.findByRole('dialog', { name: 'Ticket details' }); expect(await screen.findByText('Current revision 1')).toBeInTheDocument(); expect(screen.queryByRole('dialog', { name: 'Create ticket' })).not.toBeInTheDocument();
  });
  it('requires explicit discard for a new ticket draft and retains it when editing continues', async () => {
    await start(); const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Create ticket' })); const dialog = screen.getByRole('dialog', { name: 'Create ticket' }); await user.type(within(dialog).getByRole('textbox', { name: 'Ticket title' }), 'Protected new draft'); await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Discard ticket drafts?' })).toBeInTheDocument(); await user.click(screen.getByRole('button', { name: 'Keep editing' })); expect(screen.getByRole('textbox', { name: 'Ticket title' })).toHaveValue('Protected new draft');
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' })); await user.click(screen.getByRole('button', { name: 'Discard and close' })); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('guards Escape for a pending status choice without dismissing its editor', async () => {
    await start(); const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Open ticket t1' })); await screen.findByText('Current revision 1'); const detailDialog = screen.getByRole('dialog', { name: 'Ticket details' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'New status' }), 'in_progress'); fireEvent(detailDialog, new Event('cancel', { bubbles: false, cancelable: true }));
    expect(detailDialog).toHaveAttribute('open'); expect(screen.getByRole('dialog', { name: 'Discard ticket drafts?' })).toBeInTheDocument(); await user.click(screen.getByRole('button', { name: 'Keep editing' })); expect(screen.getByRole('combobox', { name: 'New status' })).toHaveValue('in_progress');
    await user.click(within(detailDialog).getByRole('button', { name: 'Close dialog' })); await user.click(screen.getByRole('button', { name: 'Discard and close' })); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('opens details directly from the visible ticket title without scrolling to the last column', async () => {
    await start(); await userEvent.click(screen.getByRole('button', { name: `Open ${openDetail().ticket.title}` }));
    expect(await screen.findByText('Current revision 1')).toBeInTheDocument(); expect(screen.getByRole('dialog', { name: 'Ticket details' })).toBeInTheDocument();
  });
  it('ignores a late queue response after unmount and aborts its request', async () => {
    let resolve!: (value: Queue) => void; vi.mocked(api.tickets).mockResolvedValueOnce(queue()).mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValueOnce(queue());
    const view = await start(); const user = userEvent.setup(); await user.type(screen.getByRole('searchbox', { name: 'Search tickets' }), 'obsolete'); await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    const obsoleteSignal = vi.mocked(api.tickets).mock.calls[1][1];
    // A filter request is replaced by unmounting; its eventual payload cannot update a new surface.
    view.unmount(); expect(obsoleteSignal?.aborted).toBe(true); await act(async () => resolve(queue())); expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
