import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, detailSchema, TicketError, transitions } from './api';
import type { Detail, Status } from './api';
import fixtures from './test-fixtures.json';
import CreateTicket from './CreateTicket';
import TicketWorkspace from './TicketWorkspace';
import Dialog from './Dialog';

const open = () => detailSchema.parse(structuredClone(fixtures.openDetail));
const callbacks = () => ({ onChanged: vi.fn(), onBusyChange: vi.fn(), onDirtyChange: vi.fn() });
function changed(base: Detail, change: { title?: string; status?: Status; comment?: string }): Detail {
  const result = structuredClone(base); const revision = base.ticket.revision + 1;
  result.ticket.revision = revision;
  const event: Detail['activity'][number] = { id: `test-event-${revision}`, ticket_id: base.ticket.id, ticket_revision: revision, kind: 'edited', actor_agent_id: 'a2', actor_name: 'Demo Blair', created_at: base.ticket.updated_at, changes: [], comment_id: null };
  if (change.title) { result.ticket.title = change.title; event.changes = [{ field: 'title', from_value: base.ticket.title, to_value: change.title }]; }
  if (change.status) { result.ticket.status = change.status; result.allowed_transitions = transitions[change.status]; event.kind = 'status_changed'; event.changes = [{ field: 'status', from_value: base.ticket.status, to_value: change.status }]; }
  if (change.comment) { const id = `test-comment-${revision}`; event.kind = 'commented'; event.comment_id = id; result.comments.push({ id, ticket_id: base.ticket.id, ticket_revision: revision, actor_agent_id: 'a2', actor_name: 'Demo Blair', body: change.comment, created_at: base.ticket.updated_at }); }
  result.activity.push(event); return detailSchema.parse(result);
}
async function workspace(detail = open()) {
  vi.spyOn(api, 'detail').mockResolvedValue(detail);
  const props = callbacks(); render(<TicketWorkspace id={detail.ticket.id} agents={fixtures.agents} actorId="a2" {...props} />);
  await screen.findByText(`Current revision ${detail.ticket.revision}`); return props;
}
afterEach(() => vi.restoreAllMocks());

describe('ticket creation', () => {
  beforeEach(() => { vi.spyOn(api, 'create').mockResolvedValue(open()); });
  function form() { const props = { onSaved: vi.fn(), onCancel: vi.fn(), onBusyChange: vi.fn(), onDirtyChange: vi.fn() }; render(<CreateTicket agents={fixtures.agents} actorId="a2" {...props} />); return props; }
  it('sends trimmed title, literal description, assignment and selected actor', async () => {
    const user = userEvent.setup(); const props = form();
    await user.type(screen.getByRole('textbox', { name: 'Ticket title' }), '  Synthetic request  ');
    await user.type(screen.getByRole('textbox', { name: 'Ticket description' }), "<script>demo()</script>\n literal context ");
    await user.selectOptions(screen.getByRole('combobox', { name: 'Priority' }), 'urgent');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Assigned agent' }), 'a3');
    await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(api.create).toHaveBeenCalledWith({ title: 'Synthetic request', description: "<script>demo()</script>\n literal context ", priority: 'urgent', assigned_agent_id: 'a3', actor_agent_id: 'a2' });
    expect(props.onSaved).toHaveBeenCalledWith(open()); expect(props.onDirtyChange).toHaveBeenLastCalledWith(true);
  });
  it('rejects a blank title and leaves cancel available', async () => {
    const props = form(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Ticket title' }), '   ');
    expect(screen.getByRole('button', { name: 'Create ticket' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' })); expect(props.onCancel).toHaveBeenCalled(); expect(api.create).not.toHaveBeenCalled();
  });
  it('retains all creation fields on failure and allows a retry', async () => {
    vi.mocked(api.create).mockRejectedValueOnce(new Error('Temporary save failure'));
    const props = form(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Ticket title' }), 'Retain this draft');
    await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Temporary save failure'); expect(screen.getByRole('textbox', { name: 'Ticket title' })).toHaveValue('Retain this draft');
    await user.click(screen.getByRole('button', { name: 'Create ticket' })); expect(props.onSaved).toHaveBeenCalledOnce();
  });
  it('disables submitting and cancellation while a create request is pending', async () => {
    let resolve!: (value: Detail) => void; vi.mocked(api.create).mockImplementation(() => new Promise(done => { resolve = done; }));
    const props = form(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Ticket title' }), 'Pending request'); await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled(); expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled(); expect(props.onBusyChange).toHaveBeenLastCalledWith(true);
    await act(async () => resolve(open())); expect(props.onBusyChange).toHaveBeenLastCalledWith(false);
  });
});

describe('revision-aware ticket workspace', () => {
  it('shows saved comments as literal text with their linked history', async () => {
    await workspace(detailSchema.parse(fixtures.detail));
    expect(screen.getByRole('region', { name: 'Saved comments' })).toHaveTextContent("<script>alert('demo')</script>");
    expect(document.querySelector('script')).toBeNull(); expect(screen.getByText('Linked comment c1')).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'New status' }); expect(within(select).getAllByRole('option').map(option => option.getAttribute('value'))).toEqual(['in_progress', 'open', 'resolved']);
  });
  it('retries a failed ticket load', async () => {
    vi.spyOn(api, 'detail').mockRejectedValueOnce(new Error('Ticket unavailable')).mockResolvedValue(open());
    render(<TicketWorkspace id="t1" agents={fixtures.agents} actorId="a1" {...callbacks()} />);
    await screen.findByText('Ticket unavailable'); await userEvent.click(screen.getByRole('button', { name: 'Retry ticket' })); expect(await screen.findByText('Current revision 1')).toBeInTheDocument();
  });
  it('blocks status/comment mutations while field edits are dirty, then discards only fields', async () => {
    await workspace(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Comment text' }), 'Keep this separate comment');
    await user.type(screen.getByRole('textbox', { name: 'Ticket title' }), ' edited');
    expect(screen.getByRole('button', { name: 'Update status' })).toBeDisabled(); expect(screen.getByRole('textbox', { name: 'Comment text' })).toBeDisabled(); expect(screen.getByRole('button', { name: 'Refresh ticket' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Discard ticket edits' }));
    expect(screen.getByRole('textbox', { name: 'Ticket title' })).toHaveValue(open().ticket.title); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('Keep this separate comment');
  });
  it('saves fields against the displayed revision without clearing the independent comment draft', async () => {
    const next = changed(open(), { title: 'Revised fictional title' }); vi.spyOn(api, 'edit').mockResolvedValue(next);
    await workspace(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Comment text' }), 'Still drafting');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticket title' }), { target: { value: '  Revised fictional title  ' } }); await user.click(screen.getByRole('button', { name: 'Save ticket' }));
    expect(api.edit).toHaveBeenCalledWith(open().ticket, expect.objectContaining({ title: 'Revised fictional title', actor_agent_id: 'a2' }));
    expect(await screen.findByText('Current revision 2')).toBeInTheDocument(); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('Still drafting');
  });
  it('retains a pending status across a comment save and applies it at the new displayed revision', async () => {
    const withComment = changed(open(), { comment: 'Document the next step' }); const withStatus = changed(withComment, { status: 'in_progress' });
    vi.spyOn(api, 'comment').mockResolvedValue(withComment); vi.spyOn(api, 'status').mockResolvedValue(withStatus);
    const props = await workspace(); const user = userEvent.setup(); await user.selectOptions(screen.getByRole('combobox', { name: 'New status' }), 'in_progress');
    expect(screen.getByRole('button', { name: 'Refresh ticket' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Comment text' }), 'Document the next step'); await user.click(screen.getByRole('button', { name: 'Add comment' }));
    expect(await screen.findByText('Current revision 2')).toBeInTheDocument(); expect(screen.getByRole('combobox', { name: 'New status' })).toHaveValue('in_progress'); expect(props.onDirtyChange).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole('button', { name: 'Update status' }));
    expect(api.status).toHaveBeenCalledWith(withComment.ticket, 'in_progress', 'a2'); expect(await screen.findByText('Current revision 3')).toBeInTheDocument(); expect(props.onDirtyChange).toHaveBeenLastCalledWith(false);
  });
  it('retains the pending status when field changes are saved or discarded', async () => {
    const next = changed(open(), { title: 'Saved field change' }); vi.spyOn(api, 'edit').mockResolvedValue(next);
    await workspace(); const user = userEvent.setup(); await user.selectOptions(screen.getByRole('combobox', { name: 'New status' }), 'in_progress');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticket title' }), { target: { value: 'Discard field change' } }); await user.click(screen.getByRole('button', { name: 'Discard ticket edits' })); expect(screen.getByRole('combobox', { name: 'New status' })).toHaveValue('in_progress');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticket title' }), { target: { value: 'Saved field change' } }); await user.click(screen.getByRole('button', { name: 'Save ticket' }));
    await screen.findByText('Current revision 2'); expect(screen.getByRole('combobox', { name: 'New status' })).toHaveValue('in_progress');
  });
  it('allows submitting the current status and reports a server-confirmed no-op', async () => {
    vi.spyOn(api, 'status').mockResolvedValue(open()); await workspace(); await userEvent.click(screen.getByRole('button', { name: 'Update status' }));
    expect(await screen.findByText('No change; current revision 1 and activity history are unchanged.')).toBeInTheDocument(); expect(api.status).toHaveBeenCalledWith(open().ticket, 'open', 'a2');
  });
  it('offers reopening a closed ticket and no unsupported state', async () => {
    const closed = detailSchema.parse(fixtures.closedDetail); vi.spyOn(api, 'status').mockResolvedValue(changed(closed, { status: 'open' })); await workspace(closed);
    const select = screen.getByRole('combobox', { name: 'New status' }); expect(within(select).getAllByRole('option').map(item => item.getAttribute('value'))).toEqual(['closed', 'open']);
    await userEvent.selectOptions(select, 'open'); await userEvent.click(screen.getByRole('button', { name: 'Update status' })); expect(api.status).toHaveBeenCalledWith(closed.ticket, 'open', 'a2');
  });
  it('retains comment text on network failure and retries the same displayed base', async () => {
    vi.spyOn(api, 'comment').mockRejectedValueOnce(new Error('Connection interrupted')).mockResolvedValue(changed(open(), { comment: 'Exact comment draft' }));
    await workspace(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Comment text' }), 'Exact comment draft'); await user.click(screen.getByRole('button', { name: 'Add comment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection interrupted'); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('Exact comment draft');
    await user.click(screen.getByRole('button', { name: 'Add comment' })); expect(api.comment).toHaveBeenNthCalledWith(2, open().ticket, 'Exact comment draft', 'a2'); await screen.findByText('Current revision 2'); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('');
  });
  it('does not submit whitespace comments', async () => {
    vi.spyOn(api, 'comment'); await workspace(); await userEvent.type(screen.getByRole('textbox', { name: 'Comment text' }), '   '); expect(screen.getByRole('button', { name: 'Add comment' })).toBeDisabled(); expect(api.comment).not.toHaveBeenCalled();
  });
  it('preserves both drafts on conflict until explicit latest review, then retains the comment', async () => {
    const latest = changed(open(), { title: 'Remote saved title' }); vi.spyOn(api, 'edit').mockRejectedValue(new TicketError('Review latest revision', 409, latest)); vi.spyOn(api, 'comment').mockResolvedValue(changed(latest, { comment: 'My retained comment' }));
    await workspace(); const user = userEvent.setup(); await user.type(screen.getByRole('textbox', { name: 'Comment text' }), 'My retained comment'); fireEvent.change(screen.getByRole('textbox', { name: 'Ticket title' }), { target: { value: 'Local field draft' } }); await user.click(screen.getByRole('button', { name: 'Save ticket' }));
    await screen.findByText('This ticket changed in another client.'); expect(screen.getByText('Current revision 1')).toBeInTheDocument(); expect(screen.getByRole('textbox', { name: 'Ticket title' })).toHaveValue('Local field draft'); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('My retained comment'); expect(screen.getByRole('button', { name: 'Save ticket' })).toBeDisabled();
    await user.click(screen.getByText('Compare ticket fields')); expect(screen.getByRole('region', { name: 'Your ticket draft' })).toHaveTextContent('Local field draft'); expect(screen.getByRole('region', { name: 'Latest saved ticket' })).toHaveTextContent('Remote saved title');
    await user.click(screen.getByRole('button', { name: 'Reload latest and discard edits' })); expect(screen.getByRole('textbox', { name: 'Ticket title' })).toHaveValue('Remote saved title'); expect(screen.getByRole('textbox', { name: 'Comment text' })).toHaveValue('My retained comment');
    await user.click(screen.getByRole('button', { name: 'Add comment' })); expect(api.comment).toHaveBeenCalledWith(latest.ticket, 'My retained comment', 'a2');
  });
  it('refreshes a clean record and aborts its request on unmount', async () => {
    const spy = vi.spyOn(api, 'detail').mockResolvedValue(open()); const view = render(<TicketWorkspace id="t1" agents={fixtures.agents} actorId="a2" {...callbacks()} />);
    await screen.findByText('Current revision 1'); const firstSignal = spy.mock.calls[0][1]; await userEvent.click(screen.getByRole('button', { name: 'Refresh ticket' })); await waitFor(() => expect(spy).toHaveBeenCalledTimes(2)); expect(firstSignal?.aborted).toBe(true);
    view.unmount(); expect(spy.mock.calls[1][1]?.aborted).toBe(true);
  });
});

describe('dialog draft protection', () => {
  it('names stacked dialogs independently and focuses the visible field', () => {
    render(<><Dialog title="Ticket details" onClose={vi.fn()}><input aria-label="Draft title" /></Dialog><Dialog title="Discard ticket drafts?" onClose={vi.fn()}><button>Keep editing</button></Dialog></>);
    expect(screen.getByRole('dialog', { name: 'Ticket details' })).toBeInTheDocument(); expect(screen.getByRole('dialog', { name: 'Discard ticket drafts?' })).toBeInTheDocument(); expect(screen.getByRole('textbox', { name: 'Draft title' })).toHaveFocus();
  });
  it('delegates Escape to the draft guard without native dismissal and blocks it while busy', () => {
    const close = vi.fn(); const view = render(<Dialog title="Draft" onClose={close}><p>Draft content</p></Dialog>); const dialog = screen.getByRole('dialog');
    expect(fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }))).toBe(false); expect(close).toHaveBeenCalledOnce(); expect(dialog).toHaveAttribute('open');
    view.rerender(<Dialog title="Draft" onClose={close} busy><p>Draft content</p></Dialog>); fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true })); expect(close).toHaveBeenCalledOnce(); expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  });
});
