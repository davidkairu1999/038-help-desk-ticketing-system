import type { Priority, Status } from './api';
export const statusNames: Record<Status, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
export const priorityNames: Record<Priority, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const dateLabel = (value: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(value));
export const fieldNames: Record<string, string> = { title: 'Title', description: 'Description', priority: 'Priority', assigned_agent_id: 'Assigned agent', status: 'Status' };
